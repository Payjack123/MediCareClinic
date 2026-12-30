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
const followUpNotif = loadModule('lib/follow-up-notifications.ts', {
  '@/lib/prisma': { __esModule: true, default: {} },
  '@/lib/booking-utils': bookingUtils,
});

function createNotifMockDb({ examinations = [], prescriptions = [] } = {}) {
  const notifications = [];

  const matchesWhere = (notif, where) => {
    if (!where) return true;
    if (where.userId !== undefined && notif.userId !== where.userId) return false;
    if (where.type !== undefined && notif.type !== where.type) return false;
    if (where.message?.contains && !notif.message.includes(where.message.contains)) return false;
    if (Array.isArray(where.AND)) {
      return where.AND.every((clause) => matchesWhere(notif, clause));
    }
    return true;
  };

  return {
    notifications,
    notification: {
      findFirst: async ({ where } = {}) =>
        notifications.find((n) => matchesWhere(n, where)) || null,
      create: async ({ data }) => {
        const created = { id: notifications.length + 1, isRead: false, ...data };
        notifications.push(created);
        return created;
      },
    },
    examination: {
      findMany: async ({ where = {} } = {}) =>
        examinations.filter((ex) => {
          if (!ex.followUpDate) return false;
          if (where.doctorId && ex.doctorId !== where.doctorId) return false;
          if (where.patientId?.in && !where.patientId.in.includes(ex.patientId)) return false;
          return true;
        }),
    },
    prescription: {
      findMany: async ({ where = {} } = {}) =>
        prescriptions.filter((rx) => {
          if (!rx.followUpDate) return false;
          if (where.status?.notIn && where.status.notIn.includes(rx.status)) return false;
          if (where.doctorId && rx.doctorId !== where.doctorId) return false;
          if (where.patientId?.in && !where.patientId.in.includes(rx.patientId)) return false;
          return true;
        }),
    },
  };
}

test('formatFollowUpDateDisplay normalizes ISO and dd/MM/yyyy dates and skips empty values', () => {
  assert.deepEqual(followUpNotif.formatFollowUpDateDisplay('2027-01-05'), {
    iso: '2027-01-05',
    display: '05/01/2027',
  });
  assert.deepEqual(followUpNotif.formatFollowUpDateDisplay('05/01/2027'), {
    iso: '2027-01-05',
    display: '05/01/2027',
  });
  assert.equal(followUpNotif.formatFollowUpDateDisplay('   '), null);
  assert.equal(followUpNotif.formatFollowUpDateDisplay(null), null);
});

test('notifyFollowUpScheduled notifies both patient and doctor and deduplicates across medical record + prescription for the same date', async () => {
  const db = createNotifMockDb();

  // 1. Bác sĩ đặt tái khám trong hồ sơ bệnh án
  const first = await followUpNotif.notifyFollowUpScheduled({
    patientId: 22,
    doctorId: 240001,
    doctorName: 'BS. Nguyễn Văn Khởi',
    patientName: 'Bệnh nhân 1',
    followUpDate: '2027-01-05',
    followUpTime: '09:30',
    followUpReason: 'Kiểm tra lại huyết áp',
    patientLink: '/patient/medical-record/501',
    doctorLink: '/doctor/records/detail?id=501',
    db,
  });

  assert.equal(first.notifiedPatient, true);
  assert.equal(first.notifiedDoctor, true);
  assert.equal(db.notifications.length, 2);

  const patientNotif = db.notifications.find((n) => n.userId === 22);
  const doctorNotif = db.notifications.find((n) => n.userId === 240001);
  assert.equal(patientNotif.type, 'FOLLOW_UP');
  assert.match(patientNotif.message, /Nguyễn Văn Khởi/);
  assert.match(patientNotif.message, /05\/01\/2027 lúc 09:30/);
  assert.match(patientNotif.message, /Kiểm tra lại huyết áp/);
  assert.equal(patientNotif.link, '/patient/medical-record/501');

  assert.equal(doctorNotif.type, 'FOLLOW_UP');
  assert.match(doctorNotif.message, /Bệnh nhân 1/);
  assert.match(doctorNotif.message, /05\/01\/2027 lúc 09:30/);
  assert.equal(doctorNotif.link, '/doctor/records/detail?id=501');

  // 2. Sau đó bác sĩ phát hành đơn thuốc với cùng ngày tái khám (định dạng dd/MM/yyyy) -> KHÔNG gửi trùng
  const duplicate = await followUpNotif.notifyFollowUpScheduled({
    patientId: 22,
    doctorId: 240001,
    doctorName: 'Nguyễn Văn Khởi',
    patientName: 'Bệnh nhân 1',
    followUpDate: '05/01/2027',
    patientLink: '/patient/prescriptions/801',
    doctorLink: '/doctor/prescriptions/801',
    db,
  });

  assert.equal(duplicate.notifiedPatient, false);
  assert.equal(duplicate.notifiedDoctor, false);
  assert.equal(db.notifications.length, 2);

  // 3. Nếu đặt một ngày tái khám khác -> gửi thông báo mới bình thường
  const differentDate = await followUpNotif.notifyFollowUpScheduled({
    patientId: 22,
    doctorId: 240001,
    doctorName: 'Nguyễn Văn Khởi',
    patientName: 'Bệnh nhân 1',
    followUpDate: '2027-01-12',
    db,
  });
  assert.equal(differentDate.notifiedPatient, true);
  assert.equal(differentDate.notifiedDoctor, true);
  assert.equal(db.notifications.length, 4);
});

test('syncUpcomingFollowUpNotifications backfills upcoming follow-ups once, skips past dates and draft prescriptions', async () => {
  const now = new Date('2026-12-30T08:00:00+07:00');
  const db = createNotifMockDb({
    examinations: [
      {
        id: 601,
        patientId: 22,
        doctorId: 240001,
        followUpDate: '2027-01-03',
        followUpTime: '08:30',
        followUpReason: 'Tái khám sau 4 ngày',
        doctor: { fullName: 'Nguyễn Văn Khởi' },
        patient: { fullName: 'Bệnh nhân 1' },
      },
      {
        id: 602,
        patientId: 22,
        doctorId: 240001,
        followUpDate: '2026-12-20', // quá khứ -> không backfill
        followUpTime: '09:00',
        followUpReason: 'Lịch cũ',
        doctor: { fullName: 'Nguyễn Văn Khởi' },
        patient: { fullName: 'Bệnh nhân 1' },
      },
    ],
    prescriptions: [
      {
        id: 701,
        patientId: 22,
        doctorId: 4,
        status: 'Đã kê',
        followUpDate: '2027-01-10',
        doctor: { fullName: 'Bác sĩ 1' },
        patient: { fullName: 'Bệnh nhân 1' },
      },
      {
        id: 702,
        patientId: 22,
        doctorId: 4,
        status: 'Nháp', // bản nháp -> không gửi
        followUpDate: '2027-01-15',
        doctor: { fullName: 'Bác sĩ 1' },
        patient: { fullName: 'Bệnh nhân 1' },
      },
    ],
  });

  // Lần 1 đồng bộ cho bệnh nhân -> tạo 2 thông báo (03/01/2027 từ bệnh án & 10/01/2027 từ đơn thuốc đã kê)
  const sync1 = await followUpNotif.syncUpcomingFollowUpNotifications({
    patientIds: [22],
    db,
    now,
  });
  assert.equal(sync1.createdCount, 2);
  assert.equal(db.notifications.length, 2);
  assert.ok(db.notifications.every((n) => n.userId === 22 && n.type === 'FOLLOW_UP'));

  // Lần 2 chạy lại -> không tạo thêm bản trùng
  const sync2 = await followUpNotif.syncUpcomingFollowUpNotifications({
    patientIds: [22],
    db,
    now,
  });
  assert.equal(sync2.createdCount, 0);
  assert.equal(db.notifications.length, 2);

  // Đồng bộ cho bác sĩ 240001 -> tạo 1 thông báo xác nhận tái khám ngày 03/01/2027
  const syncDoctor = await followUpNotif.syncUpcomingFollowUpNotifications({
    doctorId: 240001,
    db,
    now,
  });
  assert.equal(syncDoctor.createdCount, 1);
  assert.equal(db.notifications.length, 3);
  assert.equal(db.notifications[2].userId, 240001);
});

test('createDoctorMedicalRecord triggers follow-up notification only when followUpDate is set', async () => {
  const followUpCalls = [];
  const mockPrisma = {
    user: {
      findUnique: async ({ where }) => ({
        id: where.id,
        fullName: where.id === 10 ? 'BS. Nguyễn Văn Khởi' : 'Bệnh nhân 1',
      }),
    },
    examination: {
      create: async ({ data }) => ({ id: 950, ...data }),
    },
    healthMetric: {
      upsert: async () => ({ id: 1 }),
    },
  };

  const recordCreateActions = loadModule('app/doctor/records/create/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': {
      cookies: async () => ({ get: (key) => (key === 'user_id' ? { value: '10' } : undefined) }),
    },
    'next/cache': { revalidatePath: () => {} },
    '@/app/actions/notifications': { createNotification: async () => {} },
    '@/lib/follow-up-notifications': {
      notifyFollowUpScheduled: async (payload) => {
        followUpCalls.push(payload);
        return { notifiedPatient: true, notifiedDoctor: true };
      },
    },
    '@/lib/examination-completion': {
      completeExaminationByAppointmentOrPatient: async () => ({ completed: true }),
    },
    '@/lib/clinical-guard': {
      ACTIVE_CLINICAL_APPOINTMENT_STATUSES: ['ĐANG KHÁM', 'Đang khám', 'ĐÃ CẤP SỐ', 'ĐÃ XÁC NHẬN'],
      validateDoctorClinicalAccess: async () => ({
        allowed: true,
        appointment: { id: 500, patientId: 22, doctorId: 10 },
      }),
    },
    '@/lib/booking-utils': bookingUtils,
    '@/lib/appointment-overdue': { syncOverdueAppointmentsAndNotify: async () => ({ markedOverdue: 0 }) },
    '@/lib/queue-rules': loadModule('lib/queue-rules.ts'),
    '@/lib/blood-type': loadModule('lib/blood-type.ts'),
    '@/lib/code-generator': {
      generateUniqueRecordCode: async () => 'BA-2612-0950',
      withUniqueCodeRetry: async (g, op) => op(await g(0)),
    },
  });

  // 1. Không đặt lịch tái khám -> không gọi notifyFollowUpScheduled
  const resNoFollowUp = await recordCreateActions.createDoctorMedicalRecord({
    patientId: 22,
    reason: 'Đau đầu',
    symptoms: 'Đau đầu nhẹ',
    diagnosis: 'Căng thẳng',
  });
  assert.equal(resNoFollowUp.success, true);
  assert.equal(followUpCalls.length, 0);

  // 2. Có đặt lịch tái khám -> gọi notifyFollowUpScheduled đầy đủ thông tin
  const resWithFollowUp = await recordCreateActions.createDoctorMedicalRecord({
    patientId: 22,
    reason: 'Tăng huyết áp',
    symptoms: 'Chóng mặt',
    diagnosis: 'Tăng huyết áp độ 1',
    followUpDate: '2027-01-08',
    followUpTime: '08:00',
    followUpReason: 'Đo lại huyết áp và chỉnh liều thuốc',
  });
  assert.equal(resWithFollowUp.success, true);
  assert.equal(followUpCalls.length, 1);
  assert.equal(followUpCalls[0].patientId, 22);
  assert.equal(followUpCalls[0].doctorId, 10);
  assert.equal(followUpCalls[0].followUpDate, '2027-01-08');
  assert.equal(followUpCalls[0].followUpTime, '08:00');
  assert.equal(followUpCalls[0].followUpReason, 'Đo lại huyết áp và chỉnh liều thuốc');
  assert.equal(followUpCalls[0].patientLink, '/patient/medical-record/950');
  assert.equal(followUpCalls[0].doctorLink, '/doctor/records/detail?id=950');
});

test('getPatientNotificationsPageData returns sorted upcoming follow-ups (deduplicated) and notifications with unread count', async () => {
  const todayIso = bookingUtils.vietnamDateTime().date;
  const futureBase = new Date(`${todayIso}T00:00:00+07:00`);
  futureBase.setUTCDate(futureBase.getUTCDate() + 3);
  const futureIso1 = bookingUtils.vietnamDateTime(futureBase).date;
  futureBase.setUTCDate(futureBase.getUTCDate() + 4);
  const futureIso2 = bookingUtils.vietnamDateTime(futureBase).date;

  const pastBase = new Date(`${todayIso}T00:00:00+07:00`);
  pastBase.setUTCDate(pastBase.getUTCDate() - 5);
  const pastIso = bookingUtils.vietnamDateTime(pastBase).date;

  const mockPrisma = {
    familyMember: {
      findMany: async () => [],
    },
    notification: {
      findMany: async () => [
        {
          id: 1,
          title: 'Lịch hẹn tái khám từ bác sĩ',
          message: `BS. Nguyễn Văn Khởi đã đặt lịch tái khám`,
          isRead: false,
          type: 'FOLLOW_UP',
          link: '/patient/medical-record/10',
          createdAt: new Date('2026-12-30T08:00:00Z'),
        },
        {
          id: 2,
          title: 'Hóa đơn viện phí đã được tổng hợp',
          message: 'Hóa đơn HD001',
          isRead: true,
          type: 'PAYMENT',
          link: '/patient/payments/invoices/details?id=HD001',
          createdAt: new Date('2026-12-29T08:00:00Z'),
        },
      ],
    },
    examination: {
      findMany: async () => [
        {
          id: 10,
          followUpDate: futureIso2,
          followUpTime: '09:00',
          followUpReason: 'Kiểm tra lại kết quả',
          doctor: {
            fullName: 'BS. Nguyễn Văn Khởi',
            doctorProfile: { specialty: { name: 'Nội tổng quát' }, department: null },
          },
        },
        {
          id: 11,
          followUpDate: pastIso,
          followUpTime: '08:00',
          followUpReason: 'Quá khứ',
          doctor: {
            fullName: 'BS. Nguyễn Văn Khởi',
            doctorProfile: { specialty: { name: 'Nội tổng quát' }, department: null },
          },
        },
      ],
    },
    prescription: {
      findMany: async () => [
        {
          id: 20,
          followUpDate: futureIso2, // trùng bác sĩ + ngày với exam 10 -> bỏ qua
          doctor: {
            fullName: 'Nguyễn Văn Khởi',
            doctorProfile: { specialty: { name: 'Nội tổng quát' }, department: null },
          },
        },
        {
          id: 21,
          followUpDate: futureIso1, // sớm hơn -> phải đứng đầu
          doctor: {
            fullName: 'Bác sĩ 1',
            doctorProfile: { specialty: { name: 'Tim mạch' }, department: null },
          },
        },
      ],
    },
  };

  const patientNotifActions = loadModule('app/patient/notifications/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': {
      cookies: async () => ({ get: (key) => (key === 'user_id' ? { value: '22' } : undefined) }),
    },
    '@/lib/appointment-overdue': {
      syncOverdueAppointmentsAndNotify: async () => ({ markedOverdue: 0 }),
    },
    '@/lib/follow-up-notifications': {
      formatFollowUpDateDisplay: followUpNotif.formatFollowUpDateDisplay,
      syncUpcomingFollowUpNotifications: async () => ({ createdCount: 0 }),
    },
    '@/lib/billing': {
      BILLABLE_APPOINTMENT_STATUSES: ['HOÀN THÀNH', 'Đã khám'],
      UNPAID_INVOICE_STATUSES: ['Chờ thanh toán', 'Chưa thanh toán', 'Quá hạn'],
    },
    '@/lib/booking-utils': bookingUtils,
    '@/lib/insurance-benefits': loadModule('lib/insurance-benefits.ts'),
    '@/lib/insurance-verification': {
      getPatientBhytVerification: async () => null,
      resolveBhytVerificationStatus: () => 'NONE',
    },
    '@/lib/invoice-due': loadModule('lib/invoice-due.ts'),
  });

  const res = await patientNotifActions.getPatientNotificationsPageData();
  assert.equal(res.success, true);
  assert.equal(res.data.unreadCount, 1);
  assert.equal(res.data.notifications.length, 2);
  assert.ok(res.data.overview);
  assert.equal(res.data.overview.upcomingFollowUps.length, 2);
  assert.equal(res.data.overview.bhytSummary.verificationStatus, 'NONE');

  // Chỉ còn 2 lịch tái khám sắp tới (loại quá khứ & loại trùng ngày cùng bác sĩ), xếp tăng dần theo ngày
  assert.equal(res.data.upcomingFollowUps.length, 2);
  assert.equal(res.data.upcomingFollowUps[0].followUpIso, futureIso1);
  assert.equal(res.data.upcomingFollowUps[0].doctorName, 'Bác sĩ 1');
  assert.equal(res.data.upcomingFollowUps[0].link, '/patient/prescriptions/21');

  assert.equal(res.data.upcomingFollowUps[1].followUpIso, futureIso2);
  assert.equal(res.data.upcomingFollowUps[1].doctorName, 'Nguyễn Văn Khởi');
  assert.equal(res.data.upcomingFollowUps[1].followUpTime, '09:00');
  assert.equal(res.data.upcomingFollowUps[1].link, '/patient/medical-record/10');
});

test('getDoctorNotificationsPageData returns doctor info, notifications, and deduplicated upcoming follow-ups', async () => {
  const todayIso = bookingUtils.vietnamDateTime().date;
  const futureBase = new Date(`${todayIso}T00:00:00+07:00`);
  futureBase.setUTCDate(futureBase.getUTCDate() + 2);
  const futureIso = bookingUtils.vietnamDateTime(futureBase).date;

  const mockPrisma = {
    user: {
      findUnique: async () => ({
        fullName: 'BS. Nguyễn Văn Khởi',
        avatar: null,
        doctorProfile: { specialty: { name: 'Nội tổng quát' }, department: null },
      }),
    },
    notification: {
      findMany: async () => [
        {
          id: 101,
          title: 'Đã đặt lịch tái khám cho bệnh nhân',
          message: 'Bạn đã đặt lịch tái khám cho bệnh nhân Bệnh nhân 1',
          isRead: false,
          type: 'FOLLOW_UP',
          link: '/doctor/records/detail?id=50',
          createdAt: new Date('2026-12-30T08:00:00Z'),
        },
      ],
    },
    examination: {
      findMany: async () => [
        {
          id: 50,
          patientId: 22,
          followUpDate: futureIso,
          followUpTime: '10:00',
          followUpReason: 'Tái khám kiểm tra định kỳ',
          patient: {
            fullName: 'Bệnh nhân 1',
            phone: '0920000001',
            patientProfile: { patientCode: 'BN001' },
          },
        },
      ],
    },
    prescription: {
      findMany: async () => [
        {
          id: 60,
          patientId: 22,
          followUpDate: futureIso, // trùng patientId + ngày -> bỏ qua
          patient: {
            fullName: 'Bệnh nhân 1',
            phone: '0920000001',
            patientProfile: { patientCode: 'BN001' },
          },
        },
      ],
    },
  };

  const doctorNotifActions = loadModule('app/doctor/notifications/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': {
      cookies: async () => ({ get: (key) => (key === 'user_id' ? { value: '240001' } : undefined) }),
    },
    '@/lib/appointment-overdue': {
      syncOverdueAppointmentsAndNotify: async () => ({ markedOverdue: 0 }),
    },
    '@/lib/follow-up-notifications': {
      formatFollowUpDateDisplay: followUpNotif.formatFollowUpDateDisplay,
      syncUpcomingFollowUpNotifications: async () => ({ createdCount: 0 }),
    },
    '@/lib/booking-utils': bookingUtils,
    '@/lib/clinical-guard': {
      doesLabTestBelongToDoctor: () => true,
    },
    '@/lib/queue-rules': loadModule('lib/queue-rules.ts'),
  });

  const res = await doctorNotifActions.getDoctorNotificationsPageData();
  assert.equal(res.success, true);
  assert.equal(res.data.doctor.name, 'BS. Nguyễn Văn Khởi');
  assert.equal(res.data.unreadCount, 1);
  assert.equal(res.data.upcomingFollowUps.length, 1);
  assert.equal(res.data.overview.upcomingFollowUps.length, 1);
  assert.equal(res.data.upcomingFollowUps[0].patientCode, 'BN001');
  assert.equal(res.data.upcomingFollowUps[0].link, '/doctor/records/detail?id=50');
});

test('getReceptionistNotificationsPageData returns synced notifications, unread count, and unified 4-pillar desk overview', async () => {
  let syncedOverdue = 0;
  const mockPrisma = {
    notification: {
      findMany: async () => [
        {
          id: 201,
          title: 'Bệnh nhân đã chuyển tiền viện phí',
          message: 'Bệnh nhân 1 đã thanh toán 150.000 ₫ cho hóa đơn HD001',
          isRead: false,
          type: 'PAYMENT',
          link: '/receptionist/invoices',
          createdAt: new Date('2026-12-30T08:10:00Z'),
        },
        {
          id: 202,
          title: 'Bác sĩ đã hoàn tất khám',
          message: 'BS. Khởi đã hoàn tất khám cho Bệnh nhân 1',
          isRead: true,
          type: 'SUCCESS',
          link: '/receptionist/queue',
          createdAt: new Date('2026-12-30T07:50:00Z'),
        },
      ],
    },
    appointment: {
      findMany: async () => [
        {
          id: 301,
          appointmentCode: 'LH-301',
          patientId: 22,
          bookingTime: '09:00',
          specialty: 'Nội tổng quát',
          room: 'P. 201',
          status: 'CHỜ XÁC NHẬN',
          queueNumber: null,
          patient: { id: 22, fullName: 'Bệnh nhân 1', patientProfile: { patientCode: 'BN001' } },
          doctor: { fullName: 'BS. Nguyễn Văn Khởi' },
        },
        {
          id: 302,
          appointmentCode: 'LH-302',
          patientId: 23,
          bookingTime: '09:30',
          specialty: 'Tim mạch',
          room: 'P. 202',
          status: 'ĐANG KHÁM',
          queueNumber: 'A001',
          patient: { id: 23, fullName: 'Bệnh nhân 2', patientProfile: { patientCode: 'BN002' } },
          doctor: { fullName: 'Bác sĩ 1' },
        },
        {
          id: 303,
          appointmentCode: 'LH-303',
          patientId: 24,
          bookingTime: '10:00',
          specialty: 'Da liễu',
          room: 'P. 203',
          status: 'ĐÃ CẤP SỐ',
          queueNumber: 'A002',
          patient: { id: 24, fullName: 'Bệnh nhân 3', patientProfile: { patientCode: 'BN003' } },
          doctor: { fullName: 'Bác sĩ 2' },
        },
      ],
    },
    invoice: {
      findMany: async () => [
        {
          id: 401,
          invoiceCode: 'HD-401',
          patientId: 22,
          finalAmount: 150000,
          status: 'Chờ thanh toán',
          createdAt: new Date(),
          patient: { id: 22, fullName: 'Bệnh nhân 1', patientProfile: { patientCode: 'BN001' } },
        },
        {
          id: 402,
          invoiceCode: 'HD-402',
          patientId: 23,
          finalAmount: 200000,
          status: 'Quá hạn',
          createdAt: new Date('2026-12-20T00:00:00Z'),
          patient: { id: 23, fullName: 'Bệnh nhân 2', patientProfile: { patientCode: 'BN002' } },
        },
      ],
    },
  };

  const receptionistNotifActions = loadModule('app/receptionist/notifications/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': {
      cookies: async () => ({ get: (key) => (key === 'user_id' ? { value: '3' } : undefined) }),
    },
    '@/lib/appointment-overdue': {
      syncOverdueAppointmentsAndNotify: async () => {
        syncedOverdue++;
        return { markedOverdue: 0 };
      },
    },
    '@/lib/bhyt-notifications': {
      syncPendingBhytNotificationsForReceptionist: async () => ({
        createdCount: 0,
        pendingRequests: [
          {
            patientId: 22,
            patientCode: 'BN001',
            patientName: 'Bệnh nhân 1',
            phone: '0920000001',
            bhytCode: 'DN401000111222',
            registrationPlace: 'BV Bạch Mai',
            groupCode: 'POOR_HOUSEHOLD',
            groupLabel: 'Người thuộc hộ nghèo',
            coveragePercent: 100,
            updatedAt: '2026-12-30T08:00:00.000Z',
            link: '/receptionist/insurance?q=BN001',
          },
        ],
      }),
    },
    '@/lib/billing': {
      BILLABLE_APPOINTMENT_STATUSES: ['HOÀN THÀNH', 'Đã khám'],
      UNPAID_INVOICE_STATUSES: ['Chờ thanh toán', 'Chưa thanh toán', 'Quá hạn'],
    },
    '@/lib/booking-utils': bookingUtils,
    '@/lib/queue-rules': loadModule('lib/queue-rules.ts'),
    '@/lib/invoice-due': loadModule('lib/invoice-due.ts'),
  });

  const res = await receptionistNotifActions.getReceptionistNotificationsPageData();
  assert.equal(res.success, true);
  assert.equal(syncedOverdue, 1);
  assert.equal(res.data.notifications.length, 2);
  assert.equal(res.data.unreadCount, 1);
  assert.equal(res.data.overview.pendingCheckIns.length, 1);
  assert.equal(res.data.overview.queueItems.length, 2);
  assert.equal(res.data.overview.examiningCount, 1);
  assert.equal(res.data.overview.waitingQueueCount, 1);
  assert.equal(res.data.overview.pendingBhytRequests.length, 1);
  assert.equal(res.data.overview.pendingInvoices.length, 2);
  assert.equal(res.data.overview.overdueInvoiceCount, 1);
  assert.equal(res.data.overview.totalPendingAmount, 350000);
});

test('BHYT receptionist notifications: notifies all active receptionists with requested %, deduplicates same request, re-notifies on % change, and syncs only PENDING cards', async () => {
  const insuranceBenefits = loadModule('lib/insurance-benefits.ts');
  const insuranceVerification = loadModule('lib/insurance-verification.ts', {
    '@/lib/prisma': { __esModule: true, default: {} },
  });
  const bhytNotif = loadModule('lib/bhyt-notifications.ts', {
    '@/lib/prisma': { __esModule: true, default: {} },
    '@/lib/booking-utils': bookingUtils,
    '@/lib/insurance-benefits': insuranceBenefits,
    '@/lib/insurance-verification': insuranceVerification,
  });

  const notifications = [];
  const matchesWhere = (notif, where) => {
    if (!where) return true;
    if (where.userId !== undefined && notif.userId !== where.userId) return false;
    if (where.type !== undefined && notif.type !== where.type) return false;
    if (where.message?.contains && !notif.message.includes(where.message.contains)) return false;
    if (Array.isArray(where.AND)) return where.AND.every((c) => matchesWhere(notif, c));
    return true;
  };

  const settings = new Map([
    [
      'bhyt_verify:23',
      JSON.stringify({
        status: 'VERIFIED',
        cardNumber: 'HS401000222333',
        groupCode: 'STUDENT',
        registrationPlace: 'BV Đống Đa',
        updatedAt: '2026-12-29T05:00:00.000Z',
        verifiedAt: '2026-12-29T05:00:00.000Z',
        verifiedBy: 'Lễ tân Hương',
      }),
    ],
  ]);

  const mockDb = {
    user: {
      findMany: async ({ where }) => {
        if (where.role === 'RECEPTIONIST') {
          return [{ id: 3 }, { id: 4 }];
        }
        return [
          {
            id: 22,
            fullName: 'Bệnh nhân 1',
            phone: '0920000001',
            updatedAt: new Date('2026-12-30T07:00:00Z'),
            patientProfile: {
              patientCode: 'BN001',
              bhyt: 'DN401000111222',
              insurance: 'BV Bạch Mai',
              insuranceGroup: 'POOR_HOUSEHOLD',
            },
          },
          {
            id: 23,
            fullName: 'Bệnh nhân 2',
            phone: '0920000002',
            updatedAt: new Date('2026-12-29T05:00:00Z'),
            patientProfile: {
              patientCode: 'BN002',
              bhyt: 'HS401000222333',
              insurance: 'BV Đống Đa',
              insuranceGroup: 'STUDENT',
            },
          },
        ];
      },
    },
    systemSetting: {
      findMany: async ({ where }) =>
        (where.key?.in || [])
          .filter((k) => settings.has(k))
          .map((k) => ({ key: k, value: settings.get(k) })),
    },
    notification: {
      findFirst: async ({ where } = {}) => notifications.find((n) => matchesWhere(n, where)) || null,
      create: async ({ data }) => {
        const created = { id: notifications.length + 1, isRead: false, ...data };
        notifications.push(created);
        return created;
      },
    },
  };

  // 1. Bệnh nhân 1 cập nhật BHYT nhóm hộ nghèo (100%) -> gửi tới cả 2 lễ tân
  const first = await bhytNotif.notifyReceptionistsOfBhytVerificationNeeded({
    patientId: 22,
    patientName: 'Bệnh nhân 1',
    patientCode: 'BN001',
    cardNumber: 'DN401000111222',
    groupCode: 'POOR_HOUSEHOLD',
    db: mockDb,
  });
  assert.equal(first.notifiedCount, 2);
  assert.equal(notifications.length, 2);
  assert.equal(notifications[0].type, 'INSURANCE');
  assert.match(notifications[0].message, /100%/);
  assert.equal(notifications[0].link, '/receptionist/insurance?q=BN001');

  // 2. Gọi lại cùng thẻ & cùng mức 100% -> chống trùng lặp
  const dup = await bhytNotif.notifyReceptionistsOfBhytVerificationNeeded({
    patientId: 22,
    patientName: 'Bệnh nhân 1',
    patientCode: 'BN001',
    cardNumber: 'DN401000111222',
    groupCode: 'POOR_HOUSEHOLD',
    db: mockDb,
  });
  assert.equal(dup.notifiedCount, 0);

  // 3. Nếu bệnh nhân đổi nhóm sang lương hưu (95%) -> thông báo lại với mức hưởng mới 95%
  const changed = await bhytNotif.notifyReceptionistsOfBhytVerificationNeeded({
    patientId: 22,
    patientName: 'Bệnh nhân 1',
    patientCode: 'BN001',
    cardNumber: 'DN401000111222',
    groupCode: 'PENSIONER',
    db: mockDb,
  });
  assert.equal(changed.notifiedCount, 2);
  assert.match(notifications[2].message, /95%/);

  // 4. Sync cho lễ tân 5 mới -> chỉ lấy BN001 (PENDING), bỏ qua BN002 (đã VERIFIED), và idempotent
  const sync1 = await bhytNotif.syncPendingBhytNotificationsForReceptionist({
    receptionistId: 5,
    db: mockDb,
  });
  assert.equal(sync1.pendingRequests.length, 1);
  assert.equal(sync1.pendingRequests[0].patientCode, 'BN001');
  assert.equal(sync1.createdCount, 1);

  const sync2 = await bhytNotif.syncPendingBhytNotificationsForReceptionist({
    receptionistId: 5,
    db: mockDb,
  });
  assert.equal(sync2.createdCount, 0);
});
