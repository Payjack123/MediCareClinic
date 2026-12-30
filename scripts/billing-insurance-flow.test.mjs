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

function createBillingDb({ patientProfile = null, appointments = [], invoices = [] } = {}) {
  const settings = new Map();
  const logs = [];
  const notifications = [];
  const invoiceList = invoices.map((i) => ({ ...i }));
  let nextInvoiceId = invoiceList.reduce((m, i) => Math.max(m, i.id), 0) + 1;
  let deleteManyCalls = 0;

  const db = {
    settings,
    logs,
    notifications,
    invoices: invoiceList,
    appointments,
    get deleteManyCalls() {
      return deleteManyCalls;
    },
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
    systemLog: {
      create: async ({ data }) => {
        logs.push(data);
        return data;
      },
    },
    notification: {
      findMany: async ({ where }) =>
        notifications.filter(
          (n) => (!where.userId?.in || where.userId.in.includes(n.userId)) && (!where.title || n.title === where.title)
        ),
      create: async ({ data }) => {
        const rec = { id: notifications.length + 1, ...data };
        notifications.push(rec);
        return rec;
      },
    },
    user: {
      findUnique: async ({ where }) => {
        if (where.id !== 6) return null;
        return {
          id: 6,
          fullName: 'Bệnh nhân 6',
          patientProfile,
          appointmentsAsPatient: appointments.map((apt) => ({
            ...apt,
            doctor: { doctorProfile: { price: 150000 } },
            invoice: invoiceList.find((inv) => inv.appointmentId === apt.id) || null,
          })),
          labTests: [],
          prescriptions: [],
        };
      },
    },
    invoiceItem: {
      deleteMany: async () => ({ count: 0 }),
    },
    invoice: {
      findMany: async ({ where }) =>
        invoiceList.filter((inv) => {
          if (where.patientId && inv.patientId !== where.patientId) return false;
          if (where.status?.in && !where.status.in.includes(inv.status)) return false;
          return true;
        }),
      findUnique: async ({ where }) => invoiceList.find((inv) => inv.id === where.id) || null,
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
          createdAt: new Date('2026-12-25T08:00:00.000Z'),
          items: data.items?.create || [],
        };
        invoiceList.push(created);
        return created;
      },
      update: async ({ where, data }) => {
        const found = invoiceList.find((inv) => inv.id === where.id);
        Object.assign(found, {
          totalAmount: data.totalAmount ?? found.totalAmount,
          insuranceAmount: data.insuranceAmount ?? found.insuranceAmount,
          finalAmount: data.finalAmount ?? found.finalAmount,
          status: data.status ?? found.status,
        });
        return found;
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const inv of invoiceList) {
          if (where.id.in.includes(inv.id)) {
            Object.assign(inv, data);
            count++;
          }
        }
        return { count };
      },
      deleteMany: async () => {
        deleteManyCalls++;
        return { count: 0 };
      },
    },
    $transaction: async (cb) => cb(db),
  };

  return db;
}

test('bill-on-completion: check-in, queued, examining do NOT create invoice; cancel soft-cancels legacy invoice without deleting', async () => {
  const db = createBillingDb({
    appointments: [
      { id: 101, doctorId: 2, specialty: 'Nội', bookingDate: '25/12/2026', status: 'ĐÃ XÁC NHẬN', createdAt: new Date() },
      { id: 102, doctorId: 2, specialty: 'Nội', bookingDate: '25/12/2026', status: 'ĐÃ CẤP SỐ', createdAt: new Date() },
      { id: 103, doctorId: 2, specialty: 'Nội', bookingDate: '25/12/2026', status: 'ĐANG KHÁM', createdAt: new Date() },
      { id: 104, doctorId: 2, specialty: 'Nội', bookingDate: '25/12/2026', status: 'ĐÃ HỦY', createdAt: new Date() },
    ],
    invoices: [
      {
        id: 1,
        invoiceCode: 'HD-LEGACY',
        appointmentId: 104,
        patientId: 6,
        doctorId: 2,
        totalAmount: 150000,
        insuranceAmount: 0,
        finalAmount: 150000,
        status: 'Chờ thanh toán',
        createdAt: new Date('2026-12-25T07:00:00.000Z'),
      },
    ],
  });

  const synced = await billing.syncPatientInvoices(6, { db });
  assert.equal(synced, null);
  // Không tạo thêm bất kỳ hóa đơn nào cho các ca chưa hoàn tất khám
  assert.equal(db.invoices.length, 1);
  // Hóa đơn cũ thuộc ca ĐÃ HỦY được chuyển sang 'Đã hủy' (soft-cancel), TUYỆT ĐỐI không xóa cứng
  assert.equal(db.deleteManyCalls, 0);
  assert.equal(db.invoices[0].status, 'Đã hủy');
});

test('anti-cheat BHYT: unverified BHYT gets 0% discount; patient editing BHYT after invoice is created cannot discount or erase existing invoice', async () => {
  const profile = { bhyt: 'SELF123456', insuranceGroup: 'POOR_HOUSEHOLD' }; // Bệnh nhân tự khai báo hưởng 100%, CHƯA xác minh
  const db = createBillingDb({
    patientProfile: profile,
    appointments: [
      { id: 201, doctorId: 2, specialty: 'Nội', bookingDate: '25/12/2026', status: 'HOÀN THÀNH', createdAt: new Date() },
    ],
  });

  // 1. Bác sĩ kết thúc khám -> tạo hóa đơn 150k, vì thẻ BHYT chưa được Lễ tân xác minh nên giảm 0đ
  const first = await billing.syncPatientInvoices(6, { db });
  assert.equal(first.totalAmount, 150000);
  assert.equal(first.insuranceAmount, 0);
  assert.equal(first.finalAmount, 150000);
  assert.equal(first.coveragePercent, 0);
  assert.equal(db.invoices.length, 1);

  // 2. Sau khi có hóa đơn 150k, kể cả khi Lễ tân xác minh thẻ BHYT sau đó -> hóa đơn cũ ĐÃ KHÓA vẫn giữ nguyên 150k (không hồi tố tự động)
  await insuranceVerification.markPatientBhytVerified(
    6,
    { cardNumber: 'SELF123456', groupCode: 'POOR_HOUSEHOLD', verifiedBy: 'Lễ tân Hương' },
    db
  );
  await billing.syncPatientInvoices(6, { db });
  assert.equal(db.invoices[0].insuranceAmount, 0);
  assert.equal(db.invoices[0].finalAmount, 150000);

  // 3. Lượt khám MỚI hoàn tất sau khi thẻ đã xác minh -> TỰ ĐỘNG áp dụng đúng mức hưởng 100%
  db.appointments.push({
    id: 202,
    doctorId: 2,
    specialty: 'Nội',
    bookingDate: '25/12/2026',
    status: 'HOÀN THÀNH',
    createdAt: new Date(),
  });
  await billing.syncPatientInvoices(6, { db });
  const newInvoice = db.invoices.find((i) => i.appointmentId === 202);
  assert.ok(newInvoice);
  assert.equal(newInvoice.totalAmount, 150000);
  assert.equal(newInvoice.insuranceAmount, 150000);
  assert.equal(newInvoice.finalAmount, 0);
});

test('tamper protection: modifying card number or upgrading groupCode immediately revokes VERIFIED status back to PENDING', async () => {
  const db = createBillingDb();
  const verified = await insuranceVerification.markPatientBhytVerified(
    6,
    { cardNumber: 'DN4011234567890', groupCode: 'STUDENT', verifiedBy: 'Lễ tân Hương' },
    db
  );

  // Đúng thẻ + đúng nhóm -> VERIFIED
  assert.equal(
    insuranceVerification.resolveBhytVerificationStatus(
      { bhyt: 'DN4011234567890', insuranceGroup: 'STUDENT' },
      verified
    ),
    'VERIFIED'
  );

  // Bệnh nhân lén đổi nhóm từ STUDENT (80%) lên POOR_HOUSEHOLD (100%) -> lập tức mất VERIFIED, về PENDING
  assert.equal(
    insuranceVerification.resolveBhytVerificationStatus(
      { bhyt: 'DN4011234567890', insuranceGroup: 'POOR_HOUSEHOLD' },
      verified
    ),
    'PENDING'
  );

  // Bệnh nhân đổi mã thẻ -> lập tức về PENDING
  assert.equal(
    insuranceVerification.resolveBhytVerificationStatus(
      { bhyt: 'FAKE9999999', insuranceGroup: 'STUDENT' },
      verified
    ),
    'PENDING'
  );
});
