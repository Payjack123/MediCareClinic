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
    generateUniqueInvoiceCode: async () => 'HD000001',
    withUniqueCodeRetry: async (gen, fn) => fn(await gen(0)),
  },
  '@/lib/invoice-due': invoiceDue,
  '@/lib/insurance-verification': insuranceVerification,
  '@/lib/clinical-guard': clinicalGuard,
});

function createInMemoryPaymentEnv({
  initialInvoices = [],
  initialAppointments = [],
  receptionists = [
    { id: 101, role: 'RECEPTIONIST', status: 'Hoạt động' },
    { id: 102, role: 'RECEPTIONIST', status: 'Hoạt động' },
    { id: 103, role: 'RECEPTIONIST', status: 'Ngừng hoạt động' },
  ],
  loggedInUserId = 22,
} = {}) {
  const invoices = initialInvoices.map((inv) => ({ ...inv }));
  const appointments = initialAppointments.map((apt) => ({ ...apt }));
  const notifications = [];
  const revalidated = [];
  let nextNotifId = 1;

  const mockPrisma = {
    user: {
      findMany: async ({ where } = {}) =>
        receptionists.filter((u) => {
          if (where?.role && u.role !== where.role) return false;
          if (where?.status && u.status !== where.status) return false;
          return true;
        }),
    },
    invoice: {
      findUnique: async ({ where }) => {
        const found = invoices.find((inv) => {
          if (where?.id !== undefined) return inv.id === where.id;
          if (where?.invoiceCode !== undefined) return inv.invoiceCode === where.invoiceCode;
          return false;
        });
        return found ? { ...found } : null;
      },
      findMany: async () => invoices.map((inv) => ({ ...inv })),
      update: async ({ where, data }) => {
        const idx = invoices.findIndex((inv) => inv.id === where.id);
        assert.notEqual(idx, -1, `Invoice ${where.id} not found`);
        invoices[idx] = {
          ...invoices[idx],
          ...data,
          updatedAt: new Date(),
        };
        return { ...invoices[idx] };
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const inv of invoices) {
          if (where?.id?.in?.includes(inv.id)) {
            Object.assign(inv, data);
            count++;
          }
        }
        return { count };
      },
    },
    appointment: {
      update: async ({ where, data }) => {
        const idx = appointments.findIndex((apt) => apt.id === where.id);
        assert.notEqual(idx, -1, `Appointment ${where.id} not found`);
        appointments[idx] = { ...appointments[idx], ...data };
        return { ...appointments[idx] };
      },
    },
    notification: {
      findFirst: async ({ where } = {}) =>
        notifications.find((n) => {
          if (where?.userId !== undefined && n.userId !== where.userId) return false;
          if (where?.type !== undefined && n.type !== where.type) return false;
          if (where?.isRead !== undefined && n.isRead !== where.isRead) return false;
          if (where?.link !== undefined && n.link !== where.link) return false;
          return true;
        }) || null,
      findMany: async ({ where } = {}) =>
        notifications.filter((n) => {
          if (where?.userId?.in && !where.userId.in.includes(n.userId)) return false;
          if (where?.type !== undefined && n.type !== where.type) return false;
          if (where?.isRead !== undefined && n.isRead !== where.isRead) return false;
          if (where?.link !== undefined && n.link !== where.link) return false;
          if (where?.title !== undefined && n.title !== where.title) return false;
          return true;
        }),
      create: async ({ data }) => {
        const rec = {
          id: nextNotifId++,
          isRead: false,
          createdAt: new Date(),
          ...data,
        };
        notifications.push(rec);
        return rec;
      },
      createMany: async ({ data }) => {
        for (const row of data) {
          notifications.push({
            id: nextNotifId++,
            isRead: false,
            createdAt: new Date(),
            ...row,
          });
        }
        return { count: data.length };
      },
      update: async ({ where, data }) => {
        const idx = notifications.findIndex((n) => n.id === where.id);
        if (idx !== -1) {
          notifications[idx] = { ...notifications[idx], ...data };
          return notifications[idx];
        }
        return null;
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const n of notifications) {
          if (where?.id?.in && !where.id.in.includes(n.id)) continue;
          if (where?.userId?.in && !where.userId.in.includes(n.userId)) continue;
          if (where?.type !== undefined && n.type !== where.type) continue;
          if (where?.isRead !== undefined && n.isRead !== where.isRead) continue;
          if (where?.OR) {
            const matchedOr = where.OR.some((cond) => {
              if (cond.link !== undefined && n.link === cond.link) return true;
              if (cond.message?.contains && n.message.includes(cond.message.contains)) return true;
              return false;
            });
            if (!matchedOr) continue;
          }
          Object.assign(n, data);
          count++;
        }
        return { count };
      },
    },
  };

  const createNotificationStub = async (userId, title, message, type = 'INFO', link) => {
    const rec = await mockPrisma.notification.create({
      data: { userId, title, message, type, link: link ?? null },
    });
    return { success: true, data: rec };
  };

  const notificationHelpers = loadModule('lib/notification-helpers.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    '@/app/actions/notifications': { createNotification: createNotificationStub },
    '@/lib/booking-utils': bookingUtils,
  });

  let currentUserId = loggedInUserId;
  const patientInvoiceActions = loadModule('app/patient/payments/invoices/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': {
      cookies: async () => ({
        get: (key) => (key === 'user_id' && currentUserId ? { value: String(currentUserId) } : undefined),
      }),
    },
    'next/cache': { revalidatePath: (p) => revalidated.push(p) },
    '@/app/actions/notifications': { createNotification: createNotificationStub },
    '@/lib/notification-helpers': notificationHelpers,
    '@/lib/billing': billing,
    '@/lib/insurance-verification': insuranceVerification,
    '@/lib/invoice-due': invoiceDue,
    '@/lib/booking-utils': bookingUtils,
  });

  const receptionistFeeActions = loadModule('app/receptionist/fee/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/cache': { revalidatePath: (p) => revalidated.push(p) },
    '@/lib/billing': {
      ...billing,
      syncOverdueInvoicesAndNotify: async () => ({ markedOverdueIds: [], notifiedInvoiceCodes: [] }),
    },
    '@/lib/invoice-due': invoiceDue,
    '@/lib/code-generator': {
      generateUniquePaymentRef: async (_db, id) => `BL-261230-${String(id).padStart(3, '0')}`,
      withUniqueCodeRetry: async (gen, fn) => fn(await gen(0)),
    },
    '@/app/actions/notifications': { createNotification: createNotificationStub },
    '@/lib/notification-helpers': notificationHelpers,
  });

  return {
    invoices,
    appointments,
    notifications,
    revalidated,
    mockPrisma,
    patientInvoiceActions,
    receptionistFeeActions,
    setLoggedInUserId: (uid) => {
      currentUserId = uid;
    },
  };
}

test('evaluateInvoiceDueStatus & syncOverdueInvoicesAndNotify preserve Chờ lễ tân xác nhận status even when >3 days overdue', async () => {
  const createdAt = new Date('2026-12-20T08:00:00.000Z');
  const now = new Date('2026-12-30T08:00:00.000Z'); // quá 10 ngày

  const dueEval = invoiceDue.evaluateInvoiceDueStatus(
    createdAt,
    invoiceDue.AWAITING_CONFIRMATION_INVOICE_STATUS,
    now
  );
  assert.equal(dueEval.isAwaitingConfirmation, true);
  assert.equal(dueEval.isPaidOrClosed, false);
  assert.equal(dueEval.isOverdue, true);
  assert.equal(dueEval.effectiveStatus, 'Chờ lễ tân xác nhận');
  assert.ok(billing.UNPAID_INVOICE_STATUSES.includes('Chờ lễ tân xác nhận'));

  const invoices = [
    {
      id: 1,
      invoiceCode: 'HD900010',
      patientId: 22,
      finalAmount: 250000,
      status: 'Chờ lễ tân xác nhận',
      createdAt,
    },
  ];
  const notifications = [];
  const mockDb = {
    invoice: {
      findMany: async () => invoices.map((i) => ({ ...i })),
      updateMany: async ({ where, data }) => {
        for (const inv of invoices) {
          if (where.id.in.includes(inv.id)) Object.assign(inv, data);
        }
        return { count: where.id.in.length };
      },
    },
    notification: {
      findMany: async () => notifications,
      create: async ({ data }) => {
        notifications.push(data);
        return data;
      },
    },
  };

  const syncRes = await billing.syncOverdueInvoicesAndNotify({ now, db: mockDb });
  assert.deepEqual(syncRes.markedOverdueIds, []);
  assert.equal(invoices[0].status, 'Chờ lễ tân xác nhận');
});

test('Patient confirmInvoicePayment & mockConfirmPayment move invoice to Chờ lễ tân xác nhận, never self-mark paid, and notify active receptionists', async () => {
  const env = createInMemoryPaymentEnv({
    initialAppointments: [{ id: 50, paymentStatus: 'CHƯA THANH TOÁN', status: 'HOÀN THÀNH' }],
    initialInvoices: [
      {
        id: 10,
        invoiceCode: 'HD900002',
        appointmentId: 50,
        patientId: 22,
        totalAmount: 300000,
        insuranceAmount: 0,
        finalAmount: 300000,
        status: 'Chờ thanh toán',
        paymentMethod: null,
        paymentDate: null,
        paymentRef: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        patient: {
          fullName: 'Nguyễn Văn Minh',
          patientProfile: { patientCode: 'BN001' },
        },
      },
    ],
    loggedInUserId: 99, // Bệnh nhân khác không sở hữu hóa đơn
  });

  // 1. Bệnh nhân khác không được phép gửi yêu cầu xác nhận hộ hóa đơn của BN 22
  const unauthorized = await env.patientInvoiceActions.confirmInvoicePayment(10, 'COUNTER');
  assert.equal(unauthorized.success, false);
  assert.match(unauthorized.message, /không có quyền/i);
  assert.equal(env.invoices[0].status, 'Chờ thanh toán');

  // 2. Đúng chủ hóa đơn chọn Thanh toán tại quầy -> chỉ chuyển sang Chờ lễ tân xác nhận
  env.setLoggedInUserId(22);
  const counterRes = await env.patientInvoiceActions.confirmInvoicePayment(10, 'COUNTER');
  assert.equal(counterRes.success, true);
  assert.equal(counterRes.awaitingConfirmation, true);
  assert.equal(env.invoices[0].status, 'Chờ lễ tân xác nhận');
  assert.equal(env.invoices[0].paymentMethod, 'Tiền mặt');
  assert.equal(env.invoices[0].paymentDate, null);
  assert.equal(env.invoices[0].paymentRef, null);
  assert.equal(env.appointments[0].paymentStatus, 'CHƯA THANH TOÁN');

  // Thông báo đã gửi tới đúng 2 lễ tân đang hoạt động (không gửi lễ tân ngừng hoạt động 103)
  const recNotifsAfterCounter = env.notifications.filter((n) => [101, 102, 103].includes(n.userId));
  assert.equal(recNotifsAfterCounter.length, 2);
  assert.ok(recNotifsAfterCounter.every((n) => n.link === '/receptionist/fee/HD900002'));
  assert.ok(recNotifsAfterCounter.every((n) => n.title.includes('thanh toán tại quầy')));

  // 3. Nếu bệnh nhân chuyển sang báo Chuyển khoản qua QR (mockConfirmPayment) -> vẫn Chờ lễ tân xác nhận & cập nhật thông báo (không spam trùng)
  const mockQrRes = await env.patientInvoiceActions.mockConfirmPayment('HD900002');
  assert.equal(mockQrRes.success, true);
  assert.equal(mockQrRes.awaitingConfirmation, true);
  assert.equal(env.invoices[0].status, 'Chờ lễ tân xác nhận');
  assert.equal(env.invoices[0].paymentMethod, 'Chuyển khoản');
  assert.equal(env.invoices[0].paymentDate, null);
  assert.equal(env.appointments[0].paymentStatus, 'CHƯA THANH TOÁN');

  const recNotifsAfterBank = env.notifications.filter((n) => [101, 102].includes(n.userId));
  assert.equal(recNotifsAfterBank.length, 2); // cập nhật thông báo chưa đọc hiện có thay vì tạo trùng
  assert.ok(recNotifsAfterBank.every((n) => n.title.includes('muốn chuyển tiền')));
  assert.ok(recNotifsAfterBank.every((n) => n.message.includes('HD900002')));

  // 4. checkPayment báo chưa thanh toán & đang chờ lễ tân xác nhận
  const statusCheck = await env.patientInvoiceActions.checkPayment('HD900002');
  assert.equal(statusCheck.paid, false);
  assert.equal(statusCheck.awaitingConfirmation, true);
  assert.equal(statusCheck.pendingData.paymentMethod, 'Chuyển khoản ngân hàng');
});

test('Receptionist payInvoice finalizes payment, notifies patient, and marks receptionist request notifications read', async () => {
  const env = createInMemoryPaymentEnv({
    initialAppointments: [{ id: 60, paymentStatus: 'CHƯA THANH TOÁN', status: 'HOÀN THÀNH' }],
    initialInvoices: [
      {
        id: 20,
        invoiceCode: 'HD900020',
        appointmentId: 60,
        patientId: 22,
        totalAmount: 500000,
        insuranceAmount: 100000,
        finalAmount: 400000,
        status: 'Chờ thanh toán',
        paymentMethod: null,
        paymentDate: null,
        paymentRef: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        patient: {
          fullName: 'Trần Thị Ngọc Anh',
          patientProfile: { patientCode: 'BN002' },
        },
      },
    ],
    loggedInUserId: 22,
  });

  await env.patientInvoiceActions.confirmInvoicePayment(20, 'BANK');
  assert.equal(env.invoices[0].status, 'Chờ lễ tân xác nhận');
  assert.equal(
    env.notifications.filter((n) => [101, 102].includes(n.userId) && !n.isRead).length,
    2
  );

  // Lễ tân xác nhận đã nhận tiền chuyển khoản
  const payRes = await env.receptionistFeeActions.payInvoice(20, 'transfer');
  assert.equal(payRes.success, true);
  assert.equal(env.invoices[0].status, 'Đã thanh toán');
  assert.equal(env.invoices[0].paymentMethod, 'Chuyển khoản');
  assert.ok(env.invoices[0].paymentDate instanceof Date);
  assert.ok(env.invoices[0].paymentRef);
  assert.equal(env.appointments[0].paymentStatus, 'ĐÃ THANH TOÁN');

  // Thông báo chờ xác nhận phía lễ tân tự động chuyển đã đọc
  assert.equal(
    env.notifications.filter((n) => [101, 102].includes(n.userId) && !n.isRead).length,
    0
  );

  // Bệnh nhân nhận thông báo lễ tân đã xác nhận thanh toán
  const patientPaidNotif = env.notifications.find(
    (n) => n.userId === 22 && n.title.includes('Lễ tân đã xác nhận thanh toán')
  );
  assert.ok(patientPaidNotif);
  assert.match(patientPaidNotif.message, /HD900020/);

  // Polling phía bệnh nhân nhận ngay paid: true
  const afterPayCheck = await env.patientInvoiceActions.checkPayment('HD900020');
  assert.equal(afterPayCheck.paid, true);
  assert.equal(afterPayCheck.awaitingConfirmation, false);
});

test('Receptionist rejectPaymentConfirmation reverts invoice to Chờ thanh toán or Quá hạn, notifies patient, and allows re-notifying receptionists on retry', async () => {
  const oldDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000); // Quá hạn 5 ngày
  const freshDate = new Date();
  const env = createInMemoryPaymentEnv({
    initialInvoices: [
      {
        id: 30,
        invoiceCode: 'HD900030',
        appointmentId: null,
        patientId: 22,
        totalAmount: 200000,
        insuranceAmount: 0,
        finalAmount: 200000,
        status: 'Chờ thanh toán',
        paymentMethod: null,
        paymentDate: null,
        paymentRef: null,
        createdAt: freshDate,
        updatedAt: freshDate,
        patient: { fullName: 'Bệnh nhân A', patientProfile: { patientCode: 'BN010' } },
      },
      {
        id: 31,
        invoiceCode: 'HD900031',
        appointmentId: null,
        patientId: 22,
        totalAmount: 200000,
        insuranceAmount: 0,
        finalAmount: 200000,
        status: 'Quá hạn',
        paymentMethod: null,
        paymentDate: null,
        paymentRef: null,
        createdAt: oldDate,
        updatedAt: oldDate,
        patient: { fullName: 'Bệnh nhân A', patientProfile: { patientCode: 'BN010' } },
      },
    ],
    loggedInUserId: 22,
  });

  // Bệnh nhân bấm gửi xác nhận cho cả 2 hóa đơn nhưng không đến quầy thanh toán
  await env.patientInvoiceActions.confirmInvoicePayment(30, 'BANK');
  await env.patientInvoiceActions.confirmInvoicePayment(31, 'COUNTER');

  // Lễ tân từ chối HĐ còn hạn -> quay lại 'Chờ thanh toán'
  const rejFresh = await env.receptionistFeeActions.rejectPaymentConfirmation(
    30,
    'Chưa nhận được tiền chuyển khoản'
  );
  assert.equal(rejFresh.success, true);
  assert.equal(rejFresh.status, 'Chờ thanh toán');
  assert.equal(env.invoices[0].status, 'Chờ thanh toán');
  assert.equal(env.invoices[0].paymentMethod, null);

  // Lễ tân từ chối HĐ đã quá 3 ngày -> quay lại 'Quá hạn'
  const rejOverdue = await env.receptionistFeeActions.rejectPaymentConfirmation(
    31,
    'Bệnh nhân chưa đến quầy'
  );
  assert.equal(rejOverdue.success, true);
  assert.equal(rejOverdue.status, 'Quá hạn');
  assert.equal(env.invoices[1].status, 'Quá hạn');

  // Bệnh nhân nhận thông báo WARNING với lý do
  const warnNotifs = env.notifications.filter((n) => n.userId === 22 && n.type === 'WARNING');
  assert.equal(warnNotifs.length, 2);
  assert.match(warnNotifs[0].message, /Chưa nhận được tiền chuyển khoản/);

  // Thông báo cũ của lễ tân đã được đánh dấu đọc
  assert.equal(
    env.notifications.filter((n) => [101, 102].includes(n.userId) && !n.isRead).length,
    0
  );

  // Nếu sau đó bệnh nhân quay lại gửi yêu cầu thanh toán lại -> lễ tân nhận thông báo mới chưa đọc!
  await env.patientInvoiceActions.confirmInvoicePayment(30, 'COUNTER');
  assert.equal(
    env.notifications.filter((n) => [101, 102].includes(n.userId) && !n.isRead).length,
    2
  );
});

test('Receptionist getUnpaidInvoices prioritizes Chờ lễ tân xác nhận invoices above Quá hạn and Chờ thanh toán', async () => {
  const now = new Date();
  const fiveDaysAgo = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);
  const env = createInMemoryPaymentEnv({
    initialInvoices: [
      {
        id: 40,
        invoiceCode: 'HD-NORMAL',
        patientId: 22,
        totalAmount: 100000,
        insuranceAmount: 0,
        finalAmount: 100000,
        status: 'Chờ thanh toán',
        createdAt: now,
        updatedAt: now,
        patient: { id: 22, fullName: 'BN Thường', phone: '0900000001', patientProfile: { patientCode: 'BN01' } },
        items: [],
      },
      {
        id: 41,
        invoiceCode: 'HD-OVERDUE',
        patientId: 23,
        totalAmount: 150000,
        insuranceAmount: 0,
        finalAmount: 150000,
        status: 'Quá hạn',
        createdAt: fiveDaysAgo,
        updatedAt: fiveDaysAgo,
        patient: { id: 23, fullName: 'BN Quá hạn', phone: '0900000002', patientProfile: { patientCode: 'BN02' } },
        items: [],
      },
      {
        id: 42,
        invoiceCode: 'HD-AWAITING',
        patientId: 24,
        totalAmount: 200000,
        insuranceAmount: 0,
        finalAmount: 200000,
        status: 'Chờ lễ tân xác nhận',
        paymentMethod: 'Chuyển khoản',
        createdAt: now,
        updatedAt: now,
        patient: { id: 24, fullName: 'BN Chờ XN', phone: '0900000003', patientProfile: { patientCode: 'BN03' } },
        items: [],
      },
    ],
  });

  const res = await env.receptionistFeeActions.getUnpaidInvoices();
  assert.equal(res.success, true);
  assert.deepEqual(
    res.data.map((inv) => inv.invoiceCode),
    ['HD-AWAITING', 'HD-OVERDUE', 'HD-NORMAL']
  );
  assert.equal(res.data[0].isAwaitingConfirmation, true);
  assert.equal(res.data[0].requestedPaymentMethod, 'Chuyển khoản');
});
