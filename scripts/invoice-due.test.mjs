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

test('evaluateInvoiceDueStatus: sets payment deadline to exactly +3 days from invoice createdAt', () => {
  const createdAt = new Date('2026-12-25T08:07:00.000Z'); // 25/12/2026 15:07 GMT+7
  const nowSameDay = new Date('2026-12-25T09:00:00.000Z');

  const res = invoiceDue.evaluateInvoiceDueStatus(createdAt, 'Chờ thanh toán', nowSameDay);
  assert.equal(res.issuedDate, '25/12/2026');
  assert.equal(res.dueDate, '28/12/2026');
  assert.equal(res.dueDateTime, '28/12/2026 15:07');
  assert.equal(res.isOverdue, false);
  assert.equal(res.overdueDays, 0);
  assert.equal(res.remainingDays, 3);
  assert.equal(res.effectiveStatus, 'Chờ thanh toán');
});

test('evaluateInvoiceDueStatus: transitions to Quá hạn immediately after 3 days (72h) have elapsed', () => {
  const createdAt = new Date('2026-12-25T08:07:00.000Z');

  // Đúng mốc 72 giờ -> vẫn còn hạn
  const atExactDeadline = new Date('2026-12-28T08:07:00.000Z');
  const exactRes = invoiceDue.evaluateInvoiceDueStatus(createdAt, 'Chờ thanh toán', atExactDeadline);
  assert.equal(exactRes.isOverdue, false);
  assert.equal(exactRes.effectiveStatus, 'Chờ thanh toán');

  // Quá mốc 72 giờ 1 giây -> Quá hạn (1 ngày)
  const oneSecondPast = new Date('2026-12-28T08:07:01.000Z');
  const pastRes = invoiceDue.evaluateInvoiceDueStatus(createdAt, 'Chờ thanh toán', oneSecondPast);
  assert.equal(pastRes.isOverdue, true);
  assert.equal(pastRes.overdueDays, 1);
  assert.equal(pastRes.effectiveStatus, 'Quá hạn');

  // Quá 5 ngày sau khi tạo (= quá hạn 2 ngày)
  const fiveDaysLater = new Date('2026-12-30T08:07:00.000Z');
  const laterRes = invoiceDue.evaluateInvoiceDueStatus(createdAt, 'Chờ thanh toán', fiveDaysLater);
  assert.equal(laterRes.isOverdue, true);
  assert.equal(laterRes.overdueDays, 2);
  assert.equal(laterRes.effectiveStatus, 'Quá hạn');
});

test('evaluateInvoiceDueStatus: paid or cancelled invoices are never marked overdue', () => {
  const oldDate = new Date('2026-12-01T08:00:00.000Z');
  const now = new Date('2026-12-25T08:00:00.000Z');

  const paid = invoiceDue.evaluateInvoiceDueStatus(oldDate, 'Đã thanh toán', now);
  assert.equal(paid.isOverdue, false);
  assert.equal(paid.effectiveStatus, 'Đã thanh toán');

  const cancelled = invoiceDue.evaluateInvoiceDueStatus(oldDate, 'Hủy', now);
  assert.equal(cancelled.isOverdue, false);
  assert.equal(cancelled.effectiveStatus, 'Hủy');
});

test('syncOverdueInvoicesAndNotify: marks >3-day unpaid invoices as Quá hạn and notifies patient once without duplicates', async () => {
  const now = new Date('2026-12-25T08:00:00.000Z');
  const invoices = [
    {
      id: 1,
      invoiceCode: 'HD840001',
      patientId: 10,
      finalAmount: 150000,
      status: 'Chờ thanh toán',
      createdAt: new Date('2026-12-21T07:00:00.000Z'), // > 3 ngày -> quá hạn
    },
    {
      id: 2,
      invoiceCode: 'HD840002',
      patientId: 10,
      finalAmount: 200000,
      status: 'Chờ thanh toán',
      createdAt: new Date('2026-12-24T08:00:00.000Z'), // mới 1 ngày -> chưa quá hạn
    },
  ];
  const notifications = [];

  const mockDb = {
    invoice: {
      findMany: async () => invoices.map((i) => ({ ...i })),
      updateMany: async ({ where, data }) => {
        for (const inv of invoices) {
          if (where.id.in.includes(inv.id)) {
            Object.assign(inv, data);
          }
        }
        return { count: where.id.in.length };
      },
    },
    notification: {
      findMany: async ({ where }) =>
        notifications.filter(
          (n) => where.userId.in.includes(n.userId) && n.title === where.title
        ),
      create: async ({ data }) => {
        const rec = { id: notifications.length + 1, ...data };
        notifications.push(rec);
        return rec;
      },
    },
  };

  // Lần 1: HD840001 chuyển Quá hạn và gửi 1 thông báo; HD840002 giữ nguyên Chờ thanh toán
  const firstRun = await billing.syncOverdueInvoicesAndNotify({ now, db: mockDb });
  assert.deepEqual(firstRun.markedOverdueIds, [1]);
  assert.deepEqual(firstRun.notifiedInvoiceCodes, ['HD840001']);
  assert.equal(invoices[0].status, 'Quá hạn');
  assert.equal(invoices[1].status, 'Chờ thanh toán');
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].userId, 10);
  assert.equal(notifications[0].type, 'WARNING');
  assert.equal(notifications[0].title, invoiceDue.OVERDUE_INVOICE_NOTIFICATION_TITLE);
  assert.match(notifications[0].message, /HD840001/);
  assert.match(notifications[0].message, /quá hạn thanh toán/i);

  // Lần 2: chạy lại không gửi trùng thông báo và không update thừa
  const secondRun = await billing.syncOverdueInvoicesAndNotify({ now, db: mockDb });
  assert.deepEqual(secondRun.markedOverdueIds, []);
  assert.deepEqual(secondRun.notifiedInvoiceCodes, []);
  assert.equal(notifications.length, 1);
});
