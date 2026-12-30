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
const appointmentOverdue = loadModule('lib/appointment-overdue.ts', {
  '@/lib/prisma': { __esModule: true, default: {} },
  '@/lib/appointment-due': appointmentDue,
  '@/lib/queue-rules': queueRules,
});
const clinicalGuard = loadModule('lib/clinical-guard.ts', {
  '@/lib/prisma': { __esModule: true, default: {} },
  '@/lib/booking-utils': bookingUtils,
  '@/lib/appointment-due': appointmentDue,
  '@/lib/appointment-overdue': appointmentOverdue,
  '@/lib/queue-rules': queueRules,
});
const insuranceBenefits = loadModule('lib/insurance-benefits.ts');
const invoiceDue = loadModule('lib/invoice-due.ts');
const insuranceVerification = loadModule('lib/insurance-verification.ts', {
  '@/lib/prisma': { __esModule: true, default: {} },
});
const billing = loadModule('lib/billing.ts', {
  '@/lib/prisma': { __esModule: true, default: {} },
  '@/lib/booking-utils': bookingUtils,
  '@/lib/insurance-benefits': insuranceBenefits,
  '@/lib/code-generator': {
    generateUniqueInvoiceCode: async (_db, aptId, attempt) => `HD${aptId}${attempt}`,
    withUniqueCodeRetry: async (gen, fn) => fn(await gen(0)),
  },
  '@/lib/invoice-due': invoiceDue,
  '@/lib/insurance-verification': insuranceVerification,
  '@/lib/clinical-guard': clinicalGuard,
});

function createClinicalMockDb({
  patientId = 22,
  patientProfile = null,
  appointments = [],
  labTests = [],
  prescriptions = [],
  invoices = [],
} = {}) {
  const settings = new Map();
  const notifications = [];
  const aptList = appointments.map((a) => ({ ...a }));
  const invoiceList = invoices.map((i) => ({ ...i, items: [...(i.items || [])] }));
  let nextInvoiceId = invoiceList.reduce((m, i) => Math.max(m, i.id), 0) + 1;

  const db = {
    appointments: aptList,
    invoices: invoiceList,
    notifications,
    systemSetting: {
      findUnique: async ({ where }) => {
        const val = settings.get(where.key);
        return val ? { key: where.key, value: val } : null;
      },
      findMany: async ({ where }) => {
        const keys = where.key.in || [];
        return keys.filter((k) => settings.has(k)).map((k) => ({ key: k, value: settings.get(k) }));
      },
      upsert: async ({ where, create, update }) => {
        const val = settings.has(where.key) ? update.value : create.value;
        settings.set(where.key, val);
        return { key: where.key, value: val };
      },
    },
    notification: {
      findMany: async () => [],
      create: async ({ data }) => {
        notifications.push(data);
        return { id: notifications.length, ...data };
      },
      createMany: async ({ data }) => {
        notifications.push(...data);
        return { count: data.length };
      },
    },
    patientProfile: {
      updateMany: async () => ({ count: 1 }),
    },
    user: {
      findMany: async () => [],
      findUnique: async ({ where }) => {
        if (where.id !== patientId) return null;
        return {
          id: patientId,
          fullName: 'Bệnh nhân 1',
          patientProfile,
          appointmentsAsPatient: aptList.map((apt) => ({
            ...apt,
            doctor: {
              id: apt.doctorId,
              fullName: apt.doctor?.fullName || `Bác sĩ ${apt.doctorId}`,
              doctorProfile: { price: apt.price || 150000 },
            },
            invoice: invoiceList.find((inv) => inv.appointmentId === apt.id) || null,
          })),
          labTests,
          prescriptions,
        };
      },
    },
    appointment: {
      findMany: async ({ where = {} } = {}) =>
        aptList
          .filter((a) => {
            if (where.patientId && typeof where.patientId === 'number' && a.patientId !== where.patientId) return false;
            if (where.patientId?.in && !where.patientId.in.includes(a.patientId)) return false;
            if (where.doctorId && a.doctorId !== where.doctorId) return false;
            if (where.id && a.id !== where.id) return false;
            if (where.status?.in && !where.status.in.includes(a.status)) return false;
            return true;
          })
          .map((a) => ({
            ...a,
            invoice: invoiceList.find((inv) => inv.appointmentId === a.id) || a.invoice || null,
          })),
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const a of aptList) {
          if (a.id === where.id && (!where.status?.in || where.status.in.includes(a.status))) {
            Object.assign(a, data);
            count++;
          }
        }
        return { count };
      },
    },
    labTest: {
      findMany: async ({ where = {} } = {}) =>
        labTests.filter((t) => (!where.patientId || t.patientId === where.patientId)),
    },
    invoiceItem: {
      deleteMany: async ({ where }) => {
        const inv = invoiceList.find((i) => i.id === where.invoiceId);
        if (inv) inv.items = [];
        return { count: 0 };
      },
    },
    invoice: {
      findMany: async () => [],
      create: async ({ data }) => {
        const created = {
          id: nextInvoiceId++,
          invoiceCode: data.invoiceCode,
          appointmentId: data.appointmentId,
          patientId: data.patientId,
          doctorId: data.doctorId,
          totalAmount: data.totalAmount,
          insuranceAmount: data.insuranceAmount,
          finalAmount: data.finalAmount,
          status: data.status,
          createdAt: new Date('2026-12-29T09:10:00.000Z'),
          items: data.items?.create || [],
        };
        invoiceList.push(created);
        return created;
      },
      update: async ({ where, data }) => {
        const inv = invoiceList.find((i) => i.id === where.id);
        Object.assign(inv, {
          totalAmount: data.totalAmount ?? inv.totalAmount,
          insuranceAmount: data.insuranceAmount ?? inv.insuranceAmount,
          finalAmount: data.finalAmount ?? inv.finalAmount,
          status: data.status ?? inv.status,
          items: data.items?.create || inv.items,
        });
        return inv;
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const inv of invoiceList) {
          if (where.id?.in?.includes(inv.id) || inv.appointmentId === where.appointmentId) {
            if (!where.status?.in || where.status.in.includes(inv.status)) {
              Object.assign(inv, data);
              count++;
            }
          }
        }
        return { count };
      },
    },
    $transaction: async (cb) => cb(db),
  };

  return db;
}

const NOW_10_28_VN = new Date('2026-12-29T10:28:00+07:00');
const NOW_16_00_VN = new Date('2026-12-29T16:00:00+07:00');

test('exact bug scenario: while BS. Khởi is examining Patient 1, BS. Bác sĩ 1 is blocked from ALL clinical actions (even before and after 10:30 overdue)', async () => {
  const db = createClinicalMockDb({
    appointments: [
      {
        id: 900001,
        patientId: 22,
        doctorId: 4,
        appointmentCode: 'LH0A68332C',
        bookingDate: '29/12/2026',
        bookingTime: '10:00',
        status: 'CHỜ XÁC NHẬN',
        createdAt: new Date('2026-12-29T02:49:55Z'),
        doctor: { id: 4, fullName: 'Bác sĩ 1' },
        examination: null,
      },
      {
        id: 900002,
        patientId: 22,
        doctorId: 240001,
        appointmentCode: 'LH2C7CBCE7',
        bookingDate: '29/12/2026',
        bookingTime: '13:30',
        status: 'ĐANG KHÁM',
        createdAt: new Date('2026-12-29T03:18:36Z'),
        doctor: { id: 240001, fullName: 'Nguyễn Văn Khởi' },
        examination: null,
      },
    ],
  });

  // 1. Lúc 10:28 (BS. Khởi đang khám, lịch BS. 1 vẫn CHỜ XÁC NHẬN): mọi thao tác của BS. 1 PHẢI BỊ CHẶN
  for (const action of ['medical_record', 'lab_order', 'lab_evaluate', 'prescription', 'complete_exam']) {
    const res = await clinicalGuard.validateDoctorClinicalAccess({
      patientId: 22,
      doctorId: 4,
      action,
      db,
      now: NOW_10_28_VN,
    });
    assert.equal(res.allowed, false, `BS. 1 must be blocked for ${action} while BS. Khởi is examining`);
    assert.equal(res.code, 'PATIENT_IN_EXAM_WITH_OTHER_DOCTOR');
    assert.match(res.message, /Nguyễn Văn Khởi/);
  }

  // Workflow check cho BS. 1 trả về hasCheckedIn = false & canPrescribe = false
  const wfDoctor1 = await billing.getPatientClinicalWorkflowStatus(22, {
    doctorId: 4,
    db,
    now: NOW_10_28_VN,
  });
  assert.equal(wfDoctor1.hasCheckedIn, false);
  assert.equal(wfDoctor1.canPrescribe, false);
  assert.equal(wfDoctor1.blockedCode, 'PATIENT_IN_EXAM_WITH_OTHER_DOCTOR');

  // 2. Trong khi đó BS. Khởi (doctorId 240001) ĐƯỢC PHÉP thao tác bình thường trên lịch 900002
  const resKhoi = await clinicalGuard.validateDoctorClinicalAccess({
    patientId: 22,
    doctorId: 240001,
    action: 'medical_record',
    db,
    now: NOW_10_28_VN,
  });
  assert.equal(resKhoi.allowed, true);
  assert.equal(resKhoi.appointment?.id, 900002);

  // 3. Sau khi BS. Khởi khám xong (HOÀN THÀNH) vào lúc 16:00 -> lịch 900001 của BS. 1 bị tự động chuyển sang QUÁ HẠN -> BS. 1 VẪN BỊ CHẶN
  db.appointments.find((a) => a.id === 900002).status = 'HOÀN THÀNH';
  for (const action of ['medical_record', 'lab_order', 'prescription', 'complete_exam']) {
    const resAfter = await clinicalGuard.validateDoctorClinicalAccess({
      patientId: 22,
      doctorId: 4,
      action,
      db,
      now: NOW_16_00_VN,
    });
    assert.equal(resAfter.allowed, false, `BS. 1 must still be blocked for ${action} when appointment is overdue`);
    assert.equal(resAfter.code, 'APPOINTMENT_OVERDUE');
  }
  assert.equal(db.appointments.find((a) => a.id === 900001).status, 'QUÁ HẠN');
});

test('billing isolation: BS. Bác sĩ 1 lab tests & prescriptions from an overdue visit NEVER leak onto BS. Khởi or BS. 6 invoices', async () => {
  const db = createClinicalMockDb({
    appointments: [
      {
        id: 900002,
        patientId: 22,
        doctorId: 240001,
        specialty: 'Nội tổng quát',
        bookingDate: '29/12/2026',
        bookingTime: '13:30',
        status: 'HOÀN THÀNH',
        createdAt: new Date('2026-12-29T03:18:36Z'),
        doctor: { id: 240001, fullName: 'Nguyễn Văn Khởi' },
      },
      {
        id: 900001,
        patientId: 22,
        doctorId: 4,
        specialty: 'Tim mạch',
        bookingDate: '29/12/2026',
        bookingTime: '10:00',
        status: 'QUÁ HẠN',
        createdAt: new Date('2026-12-29T02:49:55Z'),
        doctor: { id: 4, fullName: 'Bác sĩ 1' },
      },
      {
        id: 840002,
        patientId: 22,
        doctorId: 9,
        specialty: 'Nội tổng quát',
        bookingDate: '25/12/2026',
        bookingTime: '13:30',
        status: 'HOÀN THÀNH',
        createdAt: new Date('2026-12-25T04:30:13Z'),
        doctor: { id: 9, fullName: 'Bác sĩ 6' },
      },
    ],
    // Phiếu XN & Đơn thuốc lỡ tạo bởi BS. Bác sĩ 1 ngày 29/12
    labTests: [
      {
        id: 210001,
        patientId: 22,
        testName: 'Công thức máu, Đường huyết (Glucose)',
        date: new Date('2026-12-29T03:28:13Z'),
        doctorName: 'Bác sĩ 1',
        statusType: 'evaluated',
        testsDetail: [
          { name: 'Công thức máu', price: 150000 },
          { name: 'Đường huyết (Glucose)', price: 50000 },
        ],
        notes: JSON.stringify({ doctorId: 4, appointmentId: 900001 }),
      },
      // Legacy labTest without doctorId in notes (chỉ có doctorName: "Bác sĩ 1")
      {
        id: 210002,
        patientId: 22,
        testName: 'Men gan',
        date: new Date('2026-12-29T03:28:30Z'),
        doctorName: 'Bác sĩ 1',
        statusType: 'evaluated',
        testsDetail: [{ name: 'Men gan', price: 100000 }],
        notes: JSON.stringify({}),
      },
    ],
    prescriptions: [
      {
        id: 210001,
        patientId: 22,
        doctorId: 4,
        status: 'Đã kê',
        createdAt: new Date('2026-12-29T03:29:04Z'),
        items: [{ medicationName: 'aaaaa', dosage: '500mg', remaining: '1', price: 500000 }],
      },
    ],
    invoices: [
      {
        id: 330002,
        invoiceCode: 'HD840002',
        appointmentId: 840002,
        patientId: 22,
        doctorId: 9,
        totalAmount: 150000,
        insuranceAmount: 0,
        finalAmount: 150000,
        status: 'Chờ thanh toán',
        createdAt: new Date('2026-12-25T04:32:44Z'),
        items: [],
      },
    ],
  });

  await billing.syncPatientInvoices(22, { db, now: NOW_16_00_VN });

  // 1. Hóa đơn HD900002 của BS. Nguyễn Văn Khởi CHỈ có 150,000đ phí khám của BS. Khởi (KHÔNG có XN hay thuốc của BS. 1)
  const khoiInvoice = db.invoices.find((i) => i.appointmentId === 900002);
  assert.ok(khoiInvoice);
  assert.equal(khoiInvoice.totalAmount, 150000);
  assert.equal(khoiInvoice.items.length, 1);

  // 2. Hóa đơn cũ HD840002 ngày 25/12 của BS. Bác sĩ 6 KHÔNG bị nhét XN hay thuốc ngày 29/12 của BS. 1
  const doc6Invoice = db.invoices.find((i) => i.appointmentId === 840002);
  assert.ok(doc6Invoice);
  assert.equal(doc6Invoice.totalAmount, 150000);
  assert.equal(doc6Invoice.items.length, 1);

  // 3. Lịch quá hạn 900001 của BS. Bác sĩ 1 KHÔNG được tạo hóa đơn
  assert.equal(db.invoices.find((i) => i.appointmentId === 900001), undefined);
});

test('workflow continuity: legitimate doctor who saves medical record first can still order labs & prescribe today before payment, and is blocked after payment', async () => {
  const db = createClinicalMockDb({
    appointments: [
      {
        id: 900002,
        patientId: 22,
        doctorId: 240001,
        specialty: 'Nội tổng quát',
        bookingDate: '29/12/2026',
        bookingTime: '13:30',
        status: 'HOÀN THÀNH',
        createdAt: new Date('2026-12-29T03:18:36Z'),
        doctor: { id: 240001, fullName: 'Nguyễn Văn Khởi' },
        examination: { id: 240001 },
      },
    ],
    invoices: [
      {
        id: 390001,
        invoiceCode: 'HD900002',
        appointmentId: 900002,
        patientId: 22,
        doctorId: 240001,
        totalAmount: 150000,
        insuranceAmount: 0,
        finalAmount: 150000,
        status: 'Chờ thanh toán',
        createdAt: new Date('2026-12-29T09:10:00Z'),
        items: [],
      },
    ],
  });

  // Trước khi thanh toán: BS. Khởi vẫn chỉ định XN / kê đơn cho lượt khám hôm nay được, nhưng KHÔNG tạo thêm bệnh án trùng
  const labAccess = await clinicalGuard.validateDoctorClinicalAccess({
    patientId: 22,
    doctorId: 240001,
    action: 'lab_order',
    db,
    now: NOW_16_00_VN,
  });
  assert.equal(labAccess.allowed, true);
  assert.equal(labAccess.appointment?.id, 900002);

  const dupRecordAccess = await clinicalGuard.validateDoctorClinicalAccess({
    patientId: 22,
    doctorId: 240001,
    action: 'medical_record',
    db,
    now: NOW_16_00_VN,
  });
  assert.equal(dupRecordAccess.allowed, false);

  // Sau khi bệnh nhân đã thanh toán hóa đơn -> BS. Khởi cũng bị chặn kê thêm đơn cho lượt đã đóng
  db.invoices[0].status = 'Đã thanh toán';
  const afterPaidAccess = await clinicalGuard.validateDoctorClinicalAccess({
    patientId: 22,
    doctorId: 240001,
    action: 'prescription',
    db,
    now: NOW_16_00_VN,
  });
  assert.equal(afterPaidAccess.allowed, false);
  assert.equal(afterPaidAccess.code, 'APPOINTMENT_ALREADY_COMPLETED');
});

test('queue rules: prevents calling the same patient into two rooms simultaneously', () => {
  const activeExams = [
    {
      id: 900002,
      patientId: 22,
      doctorId: 240001,
      room: 'MediCare Clinic Hà Nội - Phòng khám Nội tổng quát (P. 201)',
      doctorName: 'BS. Nguyễn Văn Khởi',
      queueNumber: 'A001',
      patientName: 'Bệnh nhân 1',
    },
  ];

  const target = {
    id: 900001,
    patientId: 22,
    doctorId: 4,
    room: 'MediCare Clinic Hà Nội - Phòng khám Tim mạch (P. 202)',
    doctorName: 'BS. Bác sĩ 1',
    queueNumber: 'A002',
    patientName: 'Bệnh nhân 1',
  };

  const blocking = queueRules.findBlockingExamination(target, activeExams);
  assert.equal(blocking?.id, 900002);

  const msg = queueRules.formatBlockingExaminationMessage(target, blocking);
  assert.match(msg, /Bệnh nhân 1/);
  assert.match(msg, /Nguyễn Văn Khởi/);
});

test('server actions end-to-end: BS. Bác sĩ 1 cannot save Examination, LabTest, LabEvaluation, or Prescription (draft/published) when blocked', async () => {
  let examCreated = 0;
  let aptCreated = 0;
  let labCreated = 0;
  let labUpdated = 0;
  let prescriptionCreated = 0;

  const appointments = [
    {
      id: 900001,
      patientId: 22,
      doctorId: 4,
      appointmentCode: 'LH0A68332C',
      bookingDate: '29/12/2026',
      bookingTime: '10:00',
      status: 'QUÁ HẠN',
      createdAt: new Date('2026-12-29T02:49:55Z'),
      doctor: { id: 4, fullName: 'Bác sĩ 1' },
      examination: null,
      invoice: null,
    },
    {
      id: 900002,
      patientId: 22,
      doctorId: 240001,
      appointmentCode: 'LH2C7CBCE7',
      bookingDate: '29/12/2026',
      bookingTime: '13:30',
      status: 'ĐANG KHÁM',
      createdAt: new Date('2026-12-29T03:18:36Z'),
      doctor: { id: 240001, fullName: 'Nguyễn Văn Khởi' },
      examination: null,
      invoice: null,
    },
  ];

  const mockPrisma = {
    user: {
      findUnique: async ({ where }) => ({
        id: where.id,
        fullName: where.id === 4 ? 'Bác sĩ 1' : where.id === 240001 ? 'Nguyễn Văn Khởi' : 'Bệnh nhân 1',
        doctorProfile: { specialty: { name: 'Tim mạch' }, department: null },
        patientProfile: { patientCode: 'BN001' },
        healthMetric: null,
      }),
      findMany: async () => [],
    },
    appointment: {
      findMany: async ({ where = {} } = {}) =>
        appointments.filter((a) => (!where.patientId || a.patientId === where.patientId)),
      create: async () => {
        aptCreated++;
        return { id: 999999 };
      },
      updateMany: async () => ({ count: 0 }),
    },
    examination: {
      create: async () => {
        examCreated++;
        return { id: 999 };
      },
    },
    labTest: {
      findUnique: async () => ({
        id: 500,
        patientId: 22,
        testName: 'Công thức máu',
        doctorName: 'Nguyễn Văn Khởi',
        notes: JSON.stringify({ doctorId: 240001, appointmentId: 900002 }),
        patient: { fullName: 'Bệnh nhân 1' },
      }),
      findMany: async () => [],
      create: async () => {
        labCreated++;
        return { id: 501, testCode: 'XN-TEST' };
      },
      update: async () => {
        labUpdated++;
        return { id: 500 };
      },
    },
    prescription: {
      create: async () => {
        prescriptionCreated++;
        return { id: 601, code: 'DT-TEST' };
      },
    },
    prescriptionItem: {
      createMany: async () => ({ count: 0 }),
    },
    notification: {
      findMany: async () => [],
      createMany: async () => ({ count: 0 }),
    },
    invoice: {
      updateMany: async () => ({ count: 0 }),
    },
    patientProfile: {
      updateMany: async () => ({ count: 0 }),
    },
  };

  const guardWithMockPrisma = loadModule('lib/clinical-guard.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    '@/lib/booking-utils': bookingUtils,
    '@/lib/appointment-due': appointmentDue,
    '@/lib/appointment-overdue': appointmentOverdue,
    '@/lib/queue-rules': queueRules,
  });

  const doctor1Cookies = {
    cookies: async () => ({ get: (k) => (k === 'user_id' ? { value: '4' } : undefined) }),
  };

  const recordCreateActions = loadModule('app/doctor/records/create/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': doctor1Cookies,
    'next/cache': { revalidatePath: () => {} },
    '@/app/actions/notifications': { createNotification: async () => {} },
    '@/lib/follow-up-notifications': { notifyFollowUpScheduled: async () => ({ notifiedPatient: false, notifiedDoctor: false }) },
    '@/lib/examination-completion': { completeExaminationByAppointmentOrPatient: async () => ({ completed: false, alreadyCompleted: false }) },
    '@/lib/clinical-guard': guardWithMockPrisma,
    '@/lib/booking-utils': bookingUtils,
    '@/lib/appointment-overdue': { syncOverdueAppointmentsAndNotify: async () => ({ markedOverdue: 0 }) },
    '@/lib/queue-rules': queueRules,
    '@/lib/blood-type': loadModule('lib/blood-type.ts'),
    '@/lib/code-generator': {
      generateUniqueRecordCode: async () => 'BA-TEST',
      withUniqueCodeRetry: async (g, op) => op(await g(0)),
    },
  });

  const testOrderActions = loadModule('app/doctor/test-orders/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': doctor1Cookies,
    'next/cache': { revalidatePath: () => {} },
    '@/app/actions/notifications': { createNotification: async () => {} },
    '@/lib/clinical-guard': guardWithMockPrisma,
    '@/lib/booking-utils': bookingUtils,
    '@/lib/appointment-overdue': { syncOverdueAppointmentsAndNotify: async () => ({ markedOverdue: 0 }) },
    '@/lib/queue-rules': queueRules,
    '@/lib/code-generator': {
      generateUniqueLabTestCode: async () => 'XN-TEST',
      withUniqueCodeRetry: async (g, op) => op(await g(0)),
    },
  });

  const testResultActions = loadModule('app/doctor/test-results/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': doctor1Cookies,
    'next/cache': { revalidatePath: () => {} },
    '@/app/actions/notifications': { createNotification: async () => {} },
    '@/lib/billing': { syncPatientInvoices: async () => null },
    '@/lib/appointment-overdue': { syncOverdueAppointmentsAndNotify: async () => ({ markedOverdue: 0 }) },
    '@/lib/clinical-guard': guardWithMockPrisma,
  });

  const prescriptionActions = loadModule('app/doctor/prescriptions/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': doctor1Cookies,
    'next/cache': { revalidatePath: () => {} },
    '@/app/actions/notifications': { createNotification: async () => {} },
    '@/lib/follow-up-notifications': { notifyFollowUpScheduled: async () => ({ notifiedPatient: false, notifiedDoctor: false }) },
    '@/lib/billing': {
      getPatientClinicalWorkflowStatus: async () => ({ hasCheckedIn: false, canPrescribe: false }),
      syncPatientInvoices: async () => null,
    },
    '@/lib/examination-completion': { completeExaminationByAppointmentOrPatient: async () => null },
    '@/lib/clinical-guard': guardWithMockPrisma,
    '@/lib/code-generator': {
      generateUniquePrescriptionCode: async () => 'DT-TEST',
      withUniqueCodeRetry: async (g, op) => op(await g(0)),
    },
  });

  // 1. Tạo bệnh án (kể cả không truyền appointmentId) -> PHẢI BỊ CHẶN, không tạo Appointment giả, không tạo Examination
  const recRes = await recordCreateActions.createDoctorMedicalRecord({
    patientId: 22,
    reason: 'Đau đầu',
    symptoms: 'Đau đầu',
    diagnosis: 'Đau đầu',
  });
  assert.equal(recRes.success, false);
  assert.match(recRes.message, /Nguyễn Văn Khởi/);

  // 2. Tạo chỉ định XN (cả draft lẫn ordered) -> PHẢI BỊ CHẶN
  for (const status of ['draft', 'ordered']) {
    const labRes = await testOrderActions.createTestOrder({
      patientId: 22,
      testNames: ['Công thức máu'],
      tests: [{ name: 'Công thức máu', price: 150000 }],
      totalPrice: 150000,
      doctorName: 'Bác sĩ 1',
      priority: 'normal',
      reason: 'Kiểm tra',
      instructions: '',
      status,
    });
    assert.equal(labRes.success, false);
  }

  // 3. Đánh giá kết quả XN của BS. Khởi -> PHẢI BỊ CHẶN
  const evalRes = await testResultActions.evaluateLabResult(500, 'normal', 'OK');
  assert.equal(evalRes.success, false);
  assert.match(evalRes.message, /bác sĩ trực tiếp chỉ định/i);

  // 4. Kê đơn thuốc (cả Nháp lẫn Đã kê) -> PHẢI BỊ CHẶN
  for (const status of ['Nháp', 'Đã kê']) {
    const rxRes = await prescriptionActions.createFullPrescription({
      patientId: 22,
      diagnosis: 'Đau đầu',
      status,
      items: [{ name: 'Paracetamol', dosage: '500mg', quantity: 10, price: 5000 }],
    });
    assert.equal(rxRes.success, false);
  }

  assert.equal(aptCreated, 0);
  assert.equal(examCreated, 0);
  assert.equal(labCreated, 0);
  assert.equal(labUpdated, 0);
  assert.equal(prescriptionCreated, 0);
});

test('getEligiblePatientsForMedicalRecord returns only active unexamined appointments of current doctor and flags patients in exam with another doctor', async () => {
  const todayIso = bookingUtils.vietnamDateTime().date;
  const [yyyy, mm, dd] = todayIso.split('-');
  const todayVn = `${dd}/${mm}/${yyyy}`;

  const appointments = [
    {
      id: 101,
      appointmentCode: 'LH-101',
      patientId: 22,
      doctorId: 4,
      bookingDate: todayVn,
      bookingTime: '09:30',
      status: 'ĐÃ CẤP SỐ',
      reason: 'Lý do: Đau đầu',
      examination: null,
      patient: {
        id: 22,
        fullName: 'Bệnh nhân 1',
        gender: 'Nam',
        dob: '2002-06-05',
        phone: '0920000001',
        patientProfile: { patientCode: 'BN001' },
      },
      doctor: { fullName: 'Bác sĩ 1' },
    },
    {
      id: 102,
      appointmentCode: 'LH-102',
      patientId: 23,
      doctorId: 4,
      bookingDate: todayVn,
      bookingTime: '10:00',
      status: 'ĐANG KHÁM',
      reason: 'Khám định kỳ',
      examination: null,
      patient: {
        id: 23,
        fullName: 'Bệnh nhân 2',
        gender: 'Nữ',
        dob: '1999-01-10',
        phone: '0920000002',
        patientProfile: { patientCode: 'BN002' },
      },
      doctor: { fullName: 'Bác sĩ 1' },
    },
    {
      id: 103,
      appointmentCode: 'LH-103',
      patientId: 24,
      doctorId: 4,
      bookingDate: todayVn,
      bookingTime: '08:30',
      status: 'ĐANG KHÁM',
      reason: 'Đã tạo bệnh án rồi',
      examination: { id: 888 },
      patient: {
        id: 24,
        fullName: 'Bệnh nhân 3',
        gender: 'Nam',
        dob: '1990-05-05',
        phone: '0920000003',
        patientProfile: { patientCode: 'BN003' },
      },
      doctor: { fullName: 'Bác sĩ 1' },
    },
    {
      id: 104,
      appointmentCode: 'LH-104',
      patientId: 22,
      doctorId: 240001,
      bookingDate: todayVn,
      bookingTime: '09:00',
      status: 'ĐANG KHÁM',
      reason: 'Đang khám BS Khởi',
      examination: null,
      patient: {
        id: 22,
        fullName: 'Bệnh nhân 1',
        gender: 'Nam',
        dob: '2002-06-05',
        phone: '0920000001',
        patientProfile: { patientCode: 'BN001' },
      },
      doctor: { fullName: 'Nguyễn Văn Khởi' },
    },
  ];

  const mockPrisma = {
    user: {
      findUnique: async ({ where }) =>
        where.id === 4
          ? {
              id: 4,
              fullName: 'Bác sĩ 1',
              doctorProfile: { specialty: { name: 'Tim mạch' }, department: null },
            }
          : null,
    },
    appointment: {
      findMany: async ({ where = {} } = {}) =>
        appointments.filter((a) => {
          if (typeof where.doctorId === 'number' && a.doctorId !== where.doctorId) return false;
          if (where.doctorId?.not !== undefined && a.doctorId === where.doctorId.not) return false;
          if (where.patientId?.in && !where.patientId.in.includes(a.patientId)) return false;
          if (where.status?.in && !where.status.in.includes(a.status)) return false;
          return true;
        }),
    },
  };

  const recordCreateActions = loadModule('app/doctor/records/create/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': {
      cookies: async () => ({ get: (k) => (k === 'user_id' ? { value: '4' } : undefined) }),
    },
    'next/cache': { revalidatePath: () => {} },
    '@/app/actions/notifications': { createNotification: async () => {} },
    '@/lib/follow-up-notifications': { notifyFollowUpScheduled: async () => ({ notifiedPatient: false, notifiedDoctor: false }) },
    '@/lib/examination-completion': { completeExaminationByAppointmentOrPatient: async () => ({ completed: false, alreadyCompleted: false }) },
    '@/lib/clinical-guard': clinicalGuard,
    '@/lib/booking-utils': bookingUtils,
    '@/lib/appointment-overdue': { syncOverdueAppointmentsAndNotify: async () => ({ markedOverdue: 0 }) },
    '@/lib/queue-rules': queueRules,
    '@/lib/blood-type': loadModule('lib/blood-type.ts'),
    '@/lib/code-generator': {
      generateUniqueRecordCode: async () => 'BA-TEST',
      withUniqueCodeRetry: async (g, op) => op(await g(0)),
    },
  });

  const res = await recordCreateActions.getEligiblePatientsForMedicalRecord();
  assert.equal(res.success, true);
  assert.equal(res.data.candidates.length, 2);

  // Bệnh nhân 2 (Đang khám) đứng trước Bệnh nhân 1 (Đã cấp số), và Bệnh nhân 3 (đã có examination) bị loại
  assert.equal(res.data.candidates[0].patientId, 23);
  assert.equal(res.data.candidates[0].status, 'Đang khám');
  assert.equal(res.data.candidates[0].canSelect, true);

  assert.equal(res.data.candidates[1].patientId, 22);
  assert.equal(res.data.candidates[1].status, 'Đã check-in');
  assert.equal(res.data.candidates[1].reason, 'Đau đầu');
  assert.equal(res.data.candidates[1].canSelect, false);
  assert.match(res.data.candidates[1].blockReason, /Nguyễn Văn Khởi/);
});

test('getEligiblePatientsForTestOrder includes active visits & today unpaid completed visits, excludes paid visits, and flags patients in exam with another doctor', async () => {
  const todayIso = bookingUtils.vietnamDateTime().date;
  const [yyyy, mm, dd] = todayIso.split('-');
  const todayVn = `${dd}/${mm}/${yyyy}`;

  const appointments = [
    {
      id: 201,
      appointmentCode: 'LH-201',
      patientId: 22,
      doctorId: 4,
      bookingDate: todayVn,
      bookingTime: '09:30',
      status: 'ĐÃ CẤP SỐ',
      reason: 'Lý do: Đau đầu',
      invoice: null,
      patient: {
        id: 22,
        fullName: 'Bệnh nhân 1',
        gender: 'Nam',
        dob: '2002-06-05',
        phone: '0920000001',
        address: 'Hà Nội',
        avatar: null,
        patientProfile: { patientCode: 'BN001', cccd: '001202000001' },
      },
      doctor: { fullName: 'Bác sĩ 1' },
    },
    {
      id: 202,
      appointmentCode: 'LH-202',
      patientId: 23,
      doctorId: 4,
      bookingDate: todayVn,
      bookingTime: '10:00',
      status: 'ĐANG KHÁM',
      reason: 'Sốt cao',
      invoice: null,
      patient: {
        id: 23,
        fullName: 'Bệnh nhân 2',
        gender: 'Nữ',
        dob: '1999-01-10',
        phone: '0920000002',
        address: 'Hà Nội',
        avatar: null,
        patientProfile: { patientCode: 'BN002', cccd: '001199000002' },
      },
      doctor: { fullName: 'Bác sĩ 1' },
    },
    {
      id: 203,
      appointmentCode: 'LH-203',
      patientId: 24,
      doctorId: 4,
      bookingDate: todayVn,
      bookingTime: '08:30',
      status: 'HOÀN THÀNH',
      reason: 'Khám tổng quát',
      invoice: { id: 901, status: 'Chờ thanh toán' },
      patient: {
        id: 24,
        fullName: 'Bệnh nhân 3',
        gender: 'Nam',
        dob: '1990-05-05',
        phone: '0920000003',
        address: 'Hà Nội',
        avatar: null,
        patientProfile: { patientCode: 'BN003', cccd: '001190000003' },
      },
      doctor: { fullName: 'Bác sĩ 1' },
    },
    {
      id: 204,
      appointmentCode: 'LH-204',
      patientId: 25,
      doctorId: 4,
      bookingDate: todayVn,
      bookingTime: '08:00',
      status: 'HOÀN THÀNH',
      reason: 'Đã đóng tiền rồi',
      invoice: { id: 902, status: 'Đã thanh toán' },
      patient: {
        id: 25,
        fullName: 'Bệnh nhân 4',
        gender: 'Nữ',
        dob: '1995-03-03',
        phone: '0920000004',
        address: 'Hà Nội',
        avatar: null,
        patientProfile: { patientCode: 'BN004', cccd: '001195000004' },
      },
      doctor: { fullName: 'Bác sĩ 1' },
    },
    {
      id: 205,
      appointmentCode: 'LH-205',
      patientId: 22,
      doctorId: 240001,
      bookingDate: todayVn,
      bookingTime: '09:00',
      status: 'ĐANG KHÁM',
      reason: 'Đang khám BS Khởi',
      invoice: null,
      patient: {
        id: 22,
        fullName: 'Bệnh nhân 1',
        gender: 'Nam',
        dob: '2002-06-05',
        phone: '0920000001',
        address: 'Hà Nội',
        avatar: null,
        patientProfile: { patientCode: 'BN001', cccd: '001202000001' },
      },
      doctor: { fullName: 'Nguyễn Văn Khởi' },
    },
  ];

  const mockPrisma = {
    user: {
      findUnique: async ({ where }) =>
        where.id === 4
          ? {
              id: 4,
              fullName: 'Bác sĩ 1',
              doctorProfile: { specialty: { name: 'Tim mạch' }, department: null },
            }
          : null,
    },
    appointment: {
      findMany: async ({ where = {} } = {}) =>
        appointments.filter((a) => {
          if (typeof where.doctorId === 'number' && a.doctorId !== where.doctorId) return false;
          if (where.doctorId?.not !== undefined && a.doctorId === where.doctorId.not) return false;
          if (where.patientId?.in && !where.patientId.in.includes(a.patientId)) return false;
          if (where.status?.in && !where.status.in.includes(a.status)) return false;
          return true;
        }),
    },
  };

  const testOrderActions = loadModule('app/doctor/test-orders/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': {
      cookies: async () => ({ get: (k) => (k === 'user_id' ? { value: '4' } : undefined) }),
    },
    'next/cache': { revalidatePath: () => {} },
    '@/app/actions/notifications': { createNotification: async () => {} },
    '@/lib/clinical-guard': clinicalGuard,
    '@/lib/booking-utils': bookingUtils,
    '@/lib/appointment-overdue': { syncOverdueAppointmentsAndNotify: async () => ({ markedOverdue: 0 }) },
    '@/lib/queue-rules': queueRules,
    '@/lib/code-generator': {
      generateUniqueLabTestCode: async () => 'XN-TEST',
      withUniqueCodeRetry: async (g, op) => op(await g(0)),
    },
  });

  const res = await testOrderActions.getEligiblePatientsForTestOrder();
  assert.equal(res.success, true);
  assert.equal(res.data.candidates.length, 3);

  // Thứ tự ưu tiên: Đang khám (BN 2) -> Đã check-in (BN 1, bị khóa vì BS Khởi đang khám) -> Đã khám chờ thanh toán (BN 3); BN 4 (đã thanh toán) bị loại
  assert.equal(res.data.candidates[0].patientId, 23);
  assert.equal(res.data.candidates[0].status, 'Đang khám');
  assert.equal(res.data.candidates[0].canSelect, true);

  assert.equal(res.data.candidates[1].patientId, 22);
  assert.equal(res.data.candidates[1].status, 'Đã check-in');
  assert.equal(res.data.candidates[1].canSelect, false);
  assert.match(res.data.candidates[1].blockReason, /Nguyễn Văn Khởi/);

  assert.equal(res.data.candidates[2].patientId, 24);
  assert.equal(res.data.candidates[2].status, 'Đã khám (chờ thanh toán)');
  assert.equal(res.data.candidates[2].canSelect, true);
});

test('getLabResults hides draft/cancelled orders, precomputes canEvaluate per clinical guard, and evaluateLabResult blocks draft or already-evaluated orders', async () => {
  const todayIso = bookingUtils.vietnamDateTime().date;
  const [yyyy, mm, dd] = todayIso.split('-');
  const todayVn = `${dd}/${mm}/${yyyy}`;

  const appointments = [
    {
      id: 301,
      appointmentCode: 'LH-301',
      patientId: 22,
      doctorId: 4,
      bookingDate: todayVn,
      bookingTime: '09:30',
      status: 'ĐÃ CẤP SỐ',
      createdAt: new Date(),
      doctor: { id: 4, fullName: 'Bác sĩ 1' },
      examination: null,
      invoice: null,
    },
    {
      id: 302,
      appointmentCode: 'LH-302',
      patientId: 22,
      doctorId: 240001,
      bookingDate: todayVn,
      bookingTime: '09:00',
      status: 'ĐANG KHÁM',
      createdAt: new Date(),
      doctor: { id: 240001, fullName: 'Nguyễn Văn Khởi' },
      examination: null,
      invoice: null,
    },
    {
      id: 303,
      appointmentCode: 'LH-303',
      patientId: 23,
      doctorId: 4,
      bookingDate: todayVn,
      bookingTime: '10:00',
      status: 'ĐANG KHÁM',
      createdAt: new Date(),
      doctor: { id: 4, fullName: 'Bác sĩ 1' },
      examination: null,
      invoice: null,
    },
  ];

  const labTests = [
    {
      id: 401,
      testCode: 'XN-401',
      patientId: 23,
      testName: 'Công thức máu',
      date: new Date(),
      doctorName: 'Bác sĩ 1',
      statusType: 'ordered',
      notes: JSON.stringify({ doctorId: 4, appointmentId: 303, indices: [] }),
      patient: {
        fullName: 'Bệnh nhân 2',
        dob: '1999-01-10',
        gender: 'Nữ',
        phone: '0920000002',
        avatar: null,
        address: 'Hà Nội',
        patientProfile: { patientCode: 'BN002', cccd: '001199000002' },
      },
    },
    {
      id: 402,
      testCode: 'XN-402',
      patientId: 22,
      testName: 'Đường huyết (Glucose)',
      date: new Date(),
      doctorName: 'Bác sĩ 1',
      statusType: 'ordered',
      notes: JSON.stringify({ doctorId: 4, appointmentId: 301, indices: [] }),
      patient: {
        fullName: 'Bệnh nhân 1',
        dob: '2002-06-05',
        gender: 'Nam',
        phone: '0920000001',
        avatar: null,
        address: 'Hà Nội',
        patientProfile: { patientCode: 'BN001', cccd: '001202000001' },
      },
    },
    {
      id: 403,
      testCode: 'XN-403',
      patientId: 23,
      testName: 'Men gan',
      date: new Date(),
      doctorName: 'Bác sĩ 1',
      statusType: 'draft',
      notes: JSON.stringify({ doctorId: 4, appointmentId: 303, indices: [] }),
      patient: {
        fullName: 'Bệnh nhân 2',
        dob: '1999-01-10',
        gender: 'Nữ',
        phone: '0920000002',
        avatar: null,
        address: 'Hà Nội',
        patientProfile: { patientCode: 'BN002', cccd: '001199000002' },
      },
    },
    {
      id: 404,
      testCode: 'XN-404',
      patientId: 23,
      testName: 'HbA1c',
      date: new Date(),
      doctorName: 'Bác sĩ 1',
      statusType: 'evaluated',
      notes: JSON.stringify({ doctorId: 4, appointmentId: 303, evaluation: 'normal', indices: [] }),
      patient: {
        fullName: 'Bệnh nhân 2',
        dob: '1999-01-10',
        gender: 'Nữ',
        phone: '0920000002',
        avatar: null,
        address: 'Hà Nội',
        patientProfile: { patientCode: 'BN002', cccd: '001199000002' },
      },
    },
  ];

  const mockPrisma = {
    user: {
      findUnique: async ({ where }) =>
        where.id === 4
          ? {
              id: 4,
              fullName: 'Bác sĩ 1',
              doctorProfile: { specialty: { name: 'Tim mạch' }, department: null },
            }
          : null,
    },
    appointment: {
      findMany: async ({ where = {} } = {}) =>
        appointments.filter((a) => (!where.patientId || a.patientId === where.patientId)),
    },
    labTest: {
      findMany: async () => labTests,
      findUnique: async ({ where }) => labTests.find((t) => t.id === where.id) || null,
      update: async () => {
        throw new Error('should not update blocked/draft/evaluated test');
      },
    },
  };

  const guardWithDb = loadModule('lib/clinical-guard.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    '@/lib/booking-utils': bookingUtils,
    '@/lib/appointment-due': appointmentDue,
    '@/lib/appointment-overdue': appointmentOverdue,
    '@/lib/queue-rules': queueRules,
  });

  const testResultActions = loadModule('app/doctor/test-results/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': {
      cookies: async () => ({ get: (k) => (k === 'user_id' ? { value: '4' } : undefined) }),
    },
    'next/cache': { revalidatePath: () => {} },
    '@/app/actions/notifications': { createNotification: async () => {} },
    '@/lib/billing': { syncPatientInvoices: async () => null },
    '@/lib/appointment-overdue': { syncOverdueAppointmentsAndNotify: async () => ({ markedOverdue: 0 }) },
    '@/lib/clinical-guard': guardWithDb,
  });

  const listRes = await testResultActions.getLabResults();
  assert.equal(listRes.success, true);
  // Draft XN-403 phải bị ẩn -> còn 3 phiếu (401, 402, 404)
  assert.equal(listRes.data.length, 3);
  assert.equal(listRes.data.find((r) => r.dbId === 403), undefined);

  const r401 = listRes.data.find((r) => r.dbId === 401);
  assert.equal(r401.canEvaluate, true);
  assert.equal(r401.evaluateBlockedReason, null);

  const r402 = listRes.data.find((r) => r.dbId === 402);
  assert.equal(r402.canEvaluate, false);
  assert.match(r402.evaluateBlockedReason, /Nguyễn Văn Khởi/);

  // Không cho đánh giá phiếu nháp hoặc phiếu đã đánh giá
  const draftEval = await testResultActions.evaluateLabResult(403, 'normal', '');
  assert.equal(draftEval.success, false);
  assert.match(draftEval.message, /nháp/i);

  const dupEval = await testResultActions.evaluateLabResult(404, 'abnormal', 'Sửa lại');
  assert.equal(dupEval.success, false);
  assert.match(dupEval.message, /đã được đánh giá/i);
});

