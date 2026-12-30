import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const requireDependency = createRequire(import.meta.url);
const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadModule(relativePath, dependencies = {}) {
  const filename = path.join(projectDirectory, relativePath);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  const compiledModule = { exports: {} };
  const execute = vm.runInThisContext(`(function(require, module, exports) { ${source}\n})`, { filename });
  execute(
    (name) => (Object.hasOwn(dependencies, name) ? dependencies[name] : requireDependency(name)),
    compiledModule,
    compiledModule.exports
  );
  return compiledModule.exports;
}

const bookingUtils = loadModule('lib/booking-utils.ts');
const queueRules = loadModule('lib/queue-rules.ts');
const appointmentDue = loadModule('lib/appointment-due.ts', {
  '@/lib/booking-utils': bookingUtils,
});

// Mốc thời gian giống màn hình thực tế: 29/12/2026 09:51 giờ Việt Nam (+07:00)
const NOW_VN = new Date('2026-12-29T09:51:00+07:00');

test('evaluateAppointmentOverdue marks past-date CHỜ XÁC NHẬN (24/12) as overdue and keeps future/upcoming slot (29/12 10:00)', () => {
  const pastUnchecked = appointmentDue.evaluateAppointmentOverdue('24/12/2026', '13:30', 'CHỜ XÁC NHẬN', NOW_VN);
  assert.equal(pastUnchecked.isOverdue, true);
  assert.equal(pastUnchecked.shouldTransition, true);
  assert.equal(pastUnchecked.shouldIncrementNoShow, true);
  assert.equal(pastUnchecked.reason, 'PAST_DATE');

  // 29/12 10:00 tại thời điểm 09:51 -> vẫn còn hạn (hạn 10:30)
  const upcomingToday = appointmentDue.evaluateAppointmentOverdue('29/12/2026', '10:00', 'CHỜ XÁC NHẬN', NOW_VN);
  assert.equal(upcomingToday.isOverdue, false);
  assert.equal(upcomingToday.shouldTransition, false);

  // 29/12 09:00 tại thời điểm 09:51 -> quá hạn ân hạn 30 phút (09:30 <= 09:51)
  const missedToday = appointmentDue.evaluateAppointmentOverdue('29/12/2026', '09:00', 'CHỜ XÁC NHẬN', NOW_VN);
  assert.equal(missedToday.isOverdue, true);
  assert.equal(missedToday.shouldTransition, true);
  assert.equal(missedToday.reason, 'PAST_SLOT_TODAY');

  // Bệnh nhân đã check-in hôm nay (09:00) đang chờ bác sĩ -> KHÔNG tự đánh dấu quá hạn trong ngày
  const checkedInToday = appointmentDue.evaluateAppointmentOverdue('29/12/2026', '09:00', 'ĐÃ XÁC NHẬN', NOW_VN);
  assert.equal(checkedInToday.isOverdue, false);

  // Lịch đã check-in từ ngày cũ (24/12) nhưng không bao giờ hoàn tất -> đánh dấu quá hạn, không cộng noShowCount
  const checkedInPastDay = appointmentDue.evaluateAppointmentOverdue('24/12/2026', '13:30', 'ĐÃ XÁC NHẬN', NOW_VN);
  assert.equal(checkedInPastDay.isOverdue, true);
  assert.equal(checkedInPastDay.shouldTransition, true);
  assert.equal(checkedInPastDay.shouldIncrementNoShow, false);

  // Lịch đã hoàn thành hoặc đã hủy -> không bao giờ bị chuyển sang Quá hạn
  assert.equal(appointmentDue.evaluateAppointmentOverdue('24/12/2026', '13:30', 'HOÀN THÀNH', NOW_VN).isOverdue, false);
  assert.equal(appointmentDue.evaluateAppointmentOverdue('24/12/2026', '13:30', 'ĐÃ HỦY', NOW_VN).isOverdue, false);
});

test('syncOverdueAppointmentsAndNotify transitions expired appointments to QUÁ HẠN, increments noShowCount, soft-cancels stray invoices, and sends deduplicated notifications', async () => {
  const appointments = [
    {
      id: 24,
      appointmentCode: 'LH24120001',
      patientId: 101,
      doctorId: 201,
      specialty: 'Nội tổng quát',
      bookingDate: '24/12/2026',
      bookingTime: '13:30',
      reason: 'Khám tổng quát',
      status: 'CHỜ XÁC NHẬN',
      patient: {
        id: 101,
        fullName: 'Bệnh nhân 1',
        patientProfile: { id: 1 },
        memberOfFamilies: [{ userId: 102 }],
      },
      doctor: { id: 201, fullName: 'Nguyễn Văn Khởi' },
    },
    {
      id: 29,
      appointmentCode: 'LH29120001',
      patientId: 101,
      doctorId: 202,
      specialty: 'Tim mạch',
      bookingDate: '29/12/2026',
      bookingTime: '10:00',
      reason: 'Khám tim mạch',
      status: 'CHỜ XÁC NHẬN',
      patient: {
        id: 101,
        fullName: 'Bệnh nhân 1',
        patientProfile: { id: 1 },
        memberOfFamilies: [],
      },
      doctor: { id: 202, fullName: 'Bác sĩ 1' },
    },
  ];

  const notifications = [];
  const invoices = [{ id: 501, appointmentId: 24, status: 'Chờ thanh toán' }];
  let noShowCount = 0;

  const mockDb = {
    appointment: {
      findMany: async ({ where }) =>
        appointments.filter((a) => {
          if (where.status?.in && !where.status.in.includes(a.status)) return false;
          if (where.patientId?.in && !where.patientId.in.includes(a.patientId)) return false;
          return true;
        }),
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const apt of appointments) {
          if (apt.id === where.id && where.status.in.includes(apt.status)) {
            apt.status = data.status;
            count++;
          }
        }
        return { count };
      },
    },
    user: {
      findMany: async () => [{ id: 301 }], // 1 lễ tân đang hoạt động
    },
    patientProfile: {
      updateMany: async ({ where, data }) => {
        if (where.userId === 101 && data.noShowCount?.increment) {
          noShowCount += data.noShowCount.increment;
        }
        return { count: 1 };
      },
    },
    invoice: {
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const inv of invoices) {
          if (inv.appointmentId === where.appointmentId && where.status.in.includes(inv.status)) {
            inv.status = data.status;
            count++;
          }
        }
        return { count };
      },
    },
    notification: {
      findMany: async ({ where }) =>
        notifications.filter(
          (n) => where.userId.in.includes(n.userId) && where.title.in.includes(n.title)
        ),
      createMany: async ({ data }) => {
        notifications.push(...data);
        return { count: data.length };
      },
    },
  };

  const overdueService = loadModule('lib/appointment-overdue.ts', {
    '@/lib/prisma': { __esModule: true, default: mockDb },
    '@/lib/appointment-due': appointmentDue,
    '@/lib/queue-rules': queueRules,
  });

  // Lần chạy 1: chuyển lịch ngày 24 sang QUÁ HẠN, giữ nguyên lịch ngày 29
  const firstRun = await overdueService.syncOverdueAppointmentsAndNotify({
    patientIds: [101],
    now: NOW_VN,
    db: mockDb,
  });

  assert.deepEqual(firstRun.markedOverdueIds, [24]);
  assert.equal(firstRun.newlyMarkedCount, 1);
  assert.equal(appointments[0].status, 'QUÁ HẠN');
  assert.equal(appointments[1].status, 'CHỜ XÁC NHẬN');
  assert.equal(noShowCount, 1);
  assert.equal(invoices[0].status, 'Đã hủy');

  // Thông báo gửi cho bệnh nhân (101), người quản lý gia đình (102), bác sĩ (201) và lễ tân (301)
  const notifiedUserIds = notifications.map((n) => n.userId).sort((a, b) => a - b);
  assert.deepEqual(notifiedUserIds, [101, 102, 201, 301]);
  assert.ok(notifications.every((n) => n.message.includes('LH24120001')));

  // Lần chạy 2: idempotent — không cập nhật lại, không tăng noShowCount, không gửi thông báo trùng
  const secondRun = await overdueService.syncOverdueAppointmentsAndNotify({
    patientIds: [101],
    now: NOW_VN,
    db: mockDb,
  });
  assert.equal(secondRun.newlyMarkedCount, 0);
  assert.equal(noShowCount, 1);
  assert.equal(notifications.length, 4);
});

test('RELEASED_APPOINTMENT_STATUSES includes QUÁ HẠN so expired slots do not block scheduling', () => {
  assert.ok(bookingUtils.RELEASED_APPOINTMENT_STATUSES.includes('QUÁ HẠN'));
});
