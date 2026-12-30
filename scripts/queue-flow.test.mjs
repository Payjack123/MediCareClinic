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
const queueService = loadModule('lib/queue-service.ts', {
  '@/lib/prisma': { __esModule: true, default: {} },
  '@/lib/generated/prisma': {
    Prisma: {
      join: (arr) => arr.join(','),
    },
  },
  '@/lib/booking-utils': bookingUtils,
  '@/lib/queue-rules': queueRules,
});

function matchesWhere(record, where = {}) {
  for (const [key, cond] of Object.entries(where)) {
    const val = record[key];
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      if ('in' in cond && !cond.in.includes(val)) return false;
      if ('not' in cond && val === cond.not) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function createMockDb(initialAppointments, options = {}) {
  const appointments = initialAppointments.map((a) => ({ ...a }));
  const lockedDoctorSets = [];
  const notifications = [];

  const tx = {
    $queryRaw: async (_strings, ...values) => {
      lockedDoctorSets.push(values);
      if (options.onLock) {
        await options.onLock(appointments, values);
      }
      return [];
    },
    notification: {
      create: async ({ data }) => {
        const record = { id: notifications.length + 1, ...data };
        notifications.push(record);
        return record;
      },
    },
    appointment: {
      findUnique: async ({ where }) => {
        const found = appointments.find((a) => a.id === where.id);
        return found ? { ...found } : null;
      },
      findMany: async ({ where }) => {
        return appointments.filter((a) => matchesWhere(a, where)).map((a) => ({ ...a }));
      },
      update: async ({ where, data }) => {
        const found = appointments.find((a) => a.id === where.id);
        if (!found) throw new Error('Not found');
        Object.assign(found, data);
        return { ...found };
      },
    },
  };

  const db = {
    $transaction: async (callback) => callback(tx),
    appointments,
    lockedDoctorSets,
    notifications,
  };

  return db;
}

test('rules: blocks same doctor & same room, allows different doctor & different room', () => {
  const active = [
    {
      id: 10,
      doctorId: 6,
      room: 'MediCare Clinic Hà Nội - Phòng khám Nội tổng quát (P. 201)',
      doctorName: 'BS. Bác sĩ 6',
      queueNumber: 'A001',
      patientName: 'Bệnh nhân 1',
    },
  ];

  const sameRoomSameDoctor = queueRules.findBlockingExamination(
    {
      id: 11,
      doctorId: 6,
      room: 'MediCare Clinic Hà Nội - Phòng khám Nội tổng quát (P. 201)',
      doctorName: 'BS. Bác sĩ 6',
      queueNumber: 'A002',
    },
    active
  );
  assert.equal(sameRoomSameDoctor?.id, 10);

  const message = queueRules.formatBlockingExaminationMessage(
    {
      id: 11,
      doctorId: 6,
      room: 'MediCare Clinic Hà Nội - Phòng khám Nội tổng quát (P. 201)',
      doctorName: 'BS. Bác sĩ 6',
    },
    sameRoomSameDoctor
  );
  assert.match(message, /BS\. Bác sĩ 6/);
  assert.match(message, /Bệnh nhân 1/);
  assert.match(message, /A001/);

  const differentRoomAndDoctor = queueRules.findBlockingExamination(
    {
      id: 12,
      doctorId: 1,
      room: 'MediCare Clinic Hà Nội - Phòng khám VIP (P. V1)',
      doctorName: 'BS. Nguyễn Văn Khởi',
      queueNumber: 'A001',
    },
    active
  );
  assert.equal(differentRoomAndDoctor, null);
});

test('rules: blocks same doctor (different room) and same physical room (different doctor), ignores placeholder rooms', () => {
  const active = [
    {
      id: 1,
      doctorId: 6,
      room: 'MediCare Clinic Hà Nội - Phòng khám Nội tổng quát (P. 201)',
      doctorName: 'BS. Bác sĩ 6',
      queueNumber: 'A001',
      patientName: 'BN 1',
    },
    {
      id: 2,
      doctorId: 9,
      room: 'Chưa xếp phòng',
      doctorName: 'BS. Bác sĩ 9',
      queueNumber: 'A001',
      patientName: 'BN 9',
    },
  ];

  // Same doctor, different room -> blocked
  assert.equal(
    queueRules.findBlockingExamination(
      { id: 3, doctorId: 6, room: 'Phòng 205' },
      active
    )?.id,
    1
  );

  // Different doctor, same physical room (different casing/spaces) -> blocked
  assert.equal(
    queueRules.findBlockingExamination(
      { id: 4, doctorId: 7, room: '  medicare clinic hà nội - phòng khám nội tổng quát (p. 201) ' },
      active
    )?.id,
    1
  );

  // Different doctor, both unassigned/placeholder rooms -> NOT blocked
  assert.equal(
    queueRules.findBlockingExamination(
      { id: 5, doctorId: 10, room: 'Chưa xếp phòng' },
      active
    ),
    null
  );
  assert.equal(
    queueRules.findBlockingExamination(
      { id: 6, doctorId: 10, room: null },
      active
    ),
    null
  );
});

test('rules: sorts queue numbers numerically and matches room filter cleanly', () => {
  const sorted = queueRules.sortQueueItems([
    { id: 3, queueNumber: 'A010' },
    { id: 1, queueNumber: 'A002' },
    { id: 2, queueNumber: 'A001' },
    { id: 4, queueNumber: 'A100' },
  ]);
  assert.deepEqual(
    sorted.map((s) => s.queueNumber),
    ['A001', 'A002', 'A010', 'A100']
  );

  assert.equal(
    queueRules.matchesRoomFilter(
      'MediCare Clinic Hà Nội - Phòng khám Nội tổng quát (P. 201)',
      'Phòng 201'
    ),
    true
  );
  assert.equal(
    queueRules.matchesRoomFilter(
      'MediCare Clinic Hà Nội - Phòng khám VIP (P. V1)',
      'Phòng 201'
    ),
    false
  );
});

test('service: exact bug scenario — BN 2 cannot be called until BN 1 finishes examination in same room/doctor', async () => {
  const room201 = 'MediCare Clinic Hà Nội - Phòng khám Nội tổng quát (P. 201)';
  const roomV1 = 'MediCare Clinic Hà Nội - Phòng khám VIP (P. V1)';

  const db = createMockDb([
    {
      id: 1,
      doctorId: 1,
      bookingDate: '25/12/2026',
      queueNumber: 'A001',
      status: 'ĐANG KHÁM',
      specialty: 'Khám VIP',
      room: roomV1,
      reason: 'Khám tổng quát',
      patient: { fullName: 'Bệnh nhân @' },
      doctor: { fullName: 'Nguyễn Văn Khởi' },
    },
    {
      id: 2,
      doctorId: 6,
      bookingDate: '25/12/2026',
      queueNumber: 'A001',
      status: 'ĐÃ CẤP SỐ',
      specialty: 'Nội tổng quát',
      room: room201,
      reason: 'Khám nội',
      patient: { fullName: 'Bệnh nhân 1' },
      doctor: { fullName: 'Bác sĩ 6' },
    },
    {
      id: 3,
      doctorId: 6,
      bookingDate: '25/12/2026',
      queueNumber: 'A002',
      status: 'ĐÃ CẤP SỐ',
      specialty: 'Nội tổng quát',
      room: room201,
      reason: 'Khám nội',
      patient: { fullName: 'Bệnh nhân 2' },
      doctor: { fullName: 'Bác sĩ 6' },
    },
  ]);

  // 1. Gọi Bệnh nhân 1 (P. 201, BS. Bác sĩ 6) -> thành công dù P. V1 đang có Bệnh nhân @
  const call1 = await queueService.callAppointmentToExamination(2, { db });
  assert.equal(call1.success, true);
  assert.equal(db.appointments.find((a) => a.id === 2).status, 'ĐANG KHÁM');

  // 2. Bệnh nhân 1 chưa khám xong -> gọi Bệnh nhân 2 (cùng P. 201 & BS. Bác sĩ 6) PHẢI BỊ CHẶN
  const call2WhileBusy = await queueService.callAppointmentToExamination(3, { db });
  assert.equal(call2WhileBusy.success, false);
  assert.equal(call2WhileBusy.code, 'ROOM_OR_DOCTOR_BUSY');
  assert.match(call2WhileBusy.message, /Bệnh nhân 1/);
  assert.match(call2WhileBusy.message, /A001/);
  assert.equal(db.appointments.find((a) => a.id === 3).status, 'ĐÃ CẤP SỐ');

  // 3. Bấm "Gọi số tiếp theo" khi chỉ còn Bệnh nhân 2 đang chờ cho P. 201 (đang bận) -> PHẢI BỊ CHẶN
  const callNextWhileBusy = await queueService.callNextAvailableAppointment('25/12/2026', undefined, db);
  assert.equal(callNextWhileBusy.success, false);
  assert.equal(callNextWhileBusy.code, 'ROOM_OR_DOCTOR_BUSY');
  assert.equal(db.appointments.find((a) => a.id === 3).status, 'ĐÃ CẤP SỐ');

  // 4. Bệnh nhân 1 khám xong (HOÀN THÀNH) -> gọi Bệnh nhân 2 thành công
  db.appointments.find((a) => a.id === 2).status = 'HOÀN THÀNH';
  const call2AfterDone = await queueService.callAppointmentToExamination(3, { db });
  assert.equal(call2AfterDone.success, true);
  assert.equal(call2AfterDone.id, 3);
  assert.equal(db.appointments.find((a) => a.id === 3).status, 'ĐANG KHÁM');
});

test('service: calling back skipped (BỎ LƯỢT) patient is also blocked while room/doctor is busy', async () => {
  const room201 = 'MediCare Clinic Hà Nội - Phòng khám Nội tổng quát (P. 201)';
  const db = createMockDb([
    {
      id: 10,
      doctorId: 6,
      bookingDate: '25/12/2026',
      queueNumber: 'A001',
      status: 'ĐANG KHÁM',
      specialty: 'Nội tổng quát',
      room: room201,
      reason: 'Khám nội',
      patient: { fullName: 'Bệnh nhân 1' },
      doctor: { fullName: 'Bác sĩ 6' },
    },
    {
      id: 11,
      doctorId: 6,
      bookingDate: '25/12/2026',
      queueNumber: 'A002',
      status: 'BỎ LƯỢT',
      specialty: 'Nội tổng quát',
      room: room201,
      reason: 'Khám nội',
      patient: { fullName: 'Bệnh nhân 2' },
      doctor: { fullName: 'Bác sĩ 6' },
    },
  ]);

  const blocked = await queueService.callAppointmentToExamination(11, { db });
  assert.equal(blocked.success, false);
  assert.equal(blocked.code, 'ROOM_OR_DOCTOR_BUSY');
  assert.equal(db.appointments.find((a) => a.id === 11).status, 'BỎ LƯỢT');

  // Hủy khám BN 1 -> gọi lại BN 2 thành công
  db.appointments.find((a) => a.id === 10).status = 'ĐÃ HỦY';
  const allowed = await queueService.callAppointmentToExamination(11, { db });
  assert.equal(allowed.success, true);
  assert.equal(db.appointments.find((a) => a.id === 11).status, 'ĐANG KHÁM');
});

test('service: callNextAvailableAppointment skips busy room to call free room, and respects filters', async () => {
  const room201 = 'MediCare Clinic Hà Nội - Phòng khám Nội tổng quát (P. 201)';
  const room302 = 'MediCare Clinic Hà Nội - Phòng khám Tim mạch (P. 302)';

  const db = createMockDb([
    {
      id: 1,
      doctorId: 6,
      bookingDate: '25/12/2026',
      queueNumber: 'A001',
      status: 'ĐANG KHÁM',
      specialty: 'Nội tổng quát',
      room: room201,
      reason: 'Khám nội',
      patient: { fullName: 'BN Nội 1' },
      doctor: { fullName: 'Bác sĩ 6' },
    },
    {
      id: 2,
      doctorId: 6,
      bookingDate: '25/12/2026',
      queueNumber: 'A002',
      status: 'ĐÃ CẤP SỐ',
      specialty: 'Nội tổng quát',
      room: room201,
      reason: 'Khám nội',
      patient: { fullName: 'BN Nội 2' },
      doctor: { fullName: 'Bác sĩ 6' },
    },
    {
      id: 3,
      doctorId: 8,
      bookingDate: '25/12/2026',
      queueNumber: 'A003',
      status: 'ĐÃ CẤP SỐ',
      specialty: 'Tim mạch',
      room: room302,
      reason: 'Khám tim',
      patient: { fullName: 'BN Tim 1' },
      doctor: { fullName: 'Bác sĩ 8' },
    },
  ]);

  // Nếu đang lọc riêng Phòng 201 -> không nhảy sang Phòng 302 mà báo Phòng 201 đang bận
  const filteredBusy = await queueService.callNextAvailableAppointment(
    '25/12/2026',
    { room: 'Phòng 201' },
    db
  );
  assert.equal(filteredBusy.success, false);
  assert.equal(filteredBusy.code, 'ROOM_OR_DOCTOR_BUSY');
  assert.equal(db.appointments.find((a) => a.id === 3).status, 'ĐÃ CẤP SỐ');

  // Nếu xem tất cả các phòng -> bỏ qua BN Nội 2 (P. 201 đang bận) và gọi BN Tim 1 (P. 302 đang trống)
  const calledFreeRoom = await queueService.callNextAvailableAppointment('25/12/2026', undefined, db);
  assert.equal(calledFreeRoom.success, true);
  assert.equal(calledFreeRoom.id, 3);
  assert.equal(db.appointments.find((a) => a.id === 2).status, 'ĐÃ CẤP SỐ');
  assert.equal(db.appointments.find((a) => a.id === 3).status, 'ĐANG KHÁM');
});

test('service: prevents race condition when another request marks BN 1 ĐANG KHÁM right before lock', async () => {
  const room201 = 'MediCare Clinic Hà Nội - Phòng khám Nội tổng quát (P. 201)';
  const db = createMockDb(
    [
      {
        id: 20,
        doctorId: 6,
        bookingDate: '25/12/2026',
        queueNumber: 'A001',
        status: 'ĐÃ CẤP SỐ',
        specialty: 'Nội tổng quát',
        room: room201,
        reason: 'Người khám: Trần Văn A - Mã BN: BN0001 - CCCD: 123 - SĐT: 0901 - ĐC: HN. Lý do: Đau đầu',
        patient: { fullName: 'Tài khoản đặt hộ' },
        doctor: { fullName: 'Bác sĩ 6' },
      },
      {
        id: 21,
        doctorId: 6,
        bookingDate: '25/12/2026',
        queueNumber: 'A002',
        status: 'ĐÃ CẤP SỐ',
        specialty: 'Nội tổng quát',
        room: room201,
        reason: 'Khám tổng quát',
        patient: { fullName: 'Bệnh nhân 2' },
        doctor: { fullName: 'Bác sĩ 6' },
      },
    ],
    {
      // Giả lập request khác vừa commit BN 20 sang ĐANG KHÁM ngay khi request này chờ lấy FOR UPDATE lock
      onLock: async (appointments) => {
        appointments.find((a) => a.id === 20).status = 'ĐANG KHÁM';
      },
    }
  );

  const res = await queueService.callAppointmentToExamination(21, { db });
  assert.equal(res.success, false);
  assert.equal(res.code, 'ROOM_OR_DOCTOR_BUSY');
  assert.match(res.message, /Trần Văn A/);
  assert.equal(db.appointments.find((a) => a.id === 21).status, 'ĐÃ CẤP SỐ');
  assert.equal(db.lockedDoctorSets.length, 1);
  assert.deepEqual(db.lockedDoctorSets[0], ['6']);
});

test('service: rejects calling non-callable statuses (HOÀN THÀNH, ĐANG KHÁM, ĐÃ HỦY, CHỜ XÁC NHẬN)', async () => {
  const db = createMockDb([
    {
      id: 30,
      doctorId: 6,
      bookingDate: '25/12/2026',
      queueNumber: 'A001',
      status: 'HOÀN THÀNH',
      specialty: 'Nội',
      room: 'P. 201',
      reason: 'Khám',
      patient: { fullName: 'BN Done' },
      doctor: { fullName: 'BS 6' },
    },
    {
      id: 31,
      doctorId: 7,
      bookingDate: '25/12/2026',
      queueNumber: 'A001',
      status: 'ĐÃ HỦY',
      specialty: 'Nội',
      room: 'P. 202',
      reason: 'Khám',
      patient: { fullName: 'BN Cancelled' },
      doctor: { fullName: 'BS 7' },
    },
    {
      id: 32,
      doctorId: 8,
      bookingDate: '25/12/2026',
      queueNumber: null,
      status: 'CHỜ XÁC NHẬN',
      specialty: 'Nội',
      room: 'P. 203',
      reason: 'Khám',
      patient: { fullName: 'BN Pending' },
      doctor: { fullName: 'BS 8' },
    },
  ]);

  for (const id of [30, 31, 32]) {
    const res = await queueService.callAppointmentToExamination(id, { db });
    assert.equal(res.success, false);
    assert.equal(res.code, 'INVALID_STATUS');
  }
});

test('timer & start timestamp: calling patient records examStartedAt notification for doctor and formats elapsed time cleanly', async () => {
  const db = createMockDb([
    {
      id: 40,
      doctorId: 6,
      appointmentCode: 'LH7FC45C3E',
      bookingDate: '25/12/2026',
      queueNumber: 'A005',
      status: 'ĐÃ CẤP SỐ',
      specialty: 'Nội tổng quát',
      room: 'MediCare Clinic Hà Nội - Phòng khám Nội tổng quát (P. 201)',
      reason: 'Khám nội',
      patient: { fullName: 'Bệnh nhân 3' },
      doctor: { fullName: 'Bác sĩ 6' },
    },
  ]);

  const res = await queueService.callAppointmentToExamination(40, { db });
  assert.equal(res.success, true);
  assert.ok(res.examStartedAt);
  assert.equal(db.notifications.length, 1);
  assert.equal(db.notifications[0].userId, 6);
  assert.equal(db.notifications[0].title, queueRules.EXAM_STARTED_NOTIFICATION_TITLE);
  assert.equal(
    queueRules.matchesAppointmentMarker(db.notifications[0].message, 'LH7FC45C3E', 40),
    true
  );
  assert.equal(
    queueRules.matchesAppointmentMarker('Gọi bệnh nhân — mã lịch #10 vào P. 201', null, 1),
    false
  );
  assert.equal(
    queueRules.matchesAppointmentMarker('Gọi bệnh nhân — mã lịch #1 vào P. 201', null, 1),
    true
  );

  const start = Date.parse('2026-12-25T07:00:00.000Z');
  assert.equal(queueRules.formatExamDuration(start, start - 5000), '00:00');
  assert.equal(queueRules.formatExamDuration(start, start + 45_000), '00:45');
  assert.equal(queueRules.formatExamDuration(start, start + 312_000), '05:12');
  assert.equal(queueRules.formatExamDuration(start, start + 3725_000), '01:02:05');
  assert.equal(queueRules.formatExamDuration(null, start), '00:00');
});

test('receptionist actions: blocks receptionist from marking appointment as HOÀN THÀNH (doctor-only completion)', async () => {
  let updateCalled = 0;
  const mockPrisma = {
    appointment: {
      update: async () => {
        updateCalled++;
        return { patientId: 1 };
      },
    },
  };

  const queueActions = loadModule('app/receptionist/queue/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/cache': { revalidatePath: () => {} },
    '@/lib/billing': { syncPatientInvoices: async () => null },
    '@/lib/booking-utils': bookingUtils,
    '@/lib/code-generator': { isUniqueConstraintError: () => false },
    '@/lib/queue-rules': queueRules,
    '@/lib/queue-service': queueService,
    '@/lib/appointment-overdue': {
      syncOverdueAppointmentsAndNotify: async () => ({
        markedOverdueIds: [],
        notifiedPatientIds: [],
        newlyMarkedCount: 0,
      }),
    },
  });

  const recApptActions = loadModule('app/receptionist/appointments/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/cache': { revalidatePath: () => {} },
    '@/lib/billing': { syncPatientInvoices: async () => null },
    '@/lib/booking-utils': bookingUtils,
    '@/app/actions/notifications': { createNotification: async () => ({ success: true }) },
    '@/lib/queue-rules': queueRules,
    '@/lib/queue-service': queueService,
    '@/lib/appointment-overdue': {
      syncOverdueAppointmentsAndNotify: async () => ({
        markedOverdueIds: [],
        notifiedPatientIds: [],
        newlyMarkedCount: 0,
      }),
    },
  });

  const qRes1 = await queueActions.updateQueueStatus(40, 'HOÀN THÀNH');
  assert.equal(qRes1.success, false);
  assert.equal(qRes1.code, 'DOCTOR_ONLY_COMPLETION');
  assert.match(qRes1.message, /bác sĩ/i);

  const qRes2 = await queueActions.updateQueueStatus(40, 'Đã khám');
  assert.equal(qRes2.success, false);
  assert.equal(qRes2.code, 'DOCTOR_ONLY_COMPLETION');

  const aRes = await recApptActions.updateAppointmentStatus(40, 'HOÀN THÀNH');
  assert.equal(aRes.success, false);
  assert.match(aRes.message, /bác sĩ/i);

  assert.equal(updateCalled, 0);

  // Hủy khám vẫn được phép từ lễ tân
  const cancelRes = await queueActions.updateQueueStatus(40, 'ĐÃ HỦY');
  assert.equal(cancelRes.success, true);
  assert.equal(updateCalled, 1);
});
