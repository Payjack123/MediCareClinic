import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const requireDependency = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadModule(relativePath, dependencies = {}) {
  const filename = path.join(root, relativePath);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const compiledModule = { exports: {} };
  const execute = vm.runInThisContext(`(function(require, module, exports) { ${source}\n})`, { filename });
  execute(name => Object.hasOwn(dependencies, name) ? dependencies[name] : requireDependency(name), compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

const dates = loadModule('lib/booking-utils.ts');
const benefits = loadModule('lib/insurance-benefits.ts');
const insuranceVerification = loadModule('lib/insurance-verification.ts', {
  '@/lib/prisma': { __esModule: true, default: {} },
});
const patientAvatar = loadModule('components/PatientAvatar.tsx');
const patientAccount = loadModule('components/PatientAccount.tsx', { './PatientAvatar': patientAvatar });

function setup({ userId = '1', role = 'PATIENT', status = 'Hoạt động', profile = null, missingUser = false, failRead = false } = {}) {
  const state = {
    profile,
    invoices: [],
    reads: [],
    writes: [],
    invalidated: [],
  };
  const actions = loadModule('app/patient/payments/insurance/actions.ts', {
    'next/headers': { cookies: async () => ({ get: () => ({ value: userId }) }) },
    'next/cache': { revalidatePath: route => state.invalidated.push(route) },
    '@/lib/booking-utils': dates,
    '@/lib/insurance-benefits': benefits,
    '@/lib/insurance-verification': insuranceVerification,
    '@/app/actions/notifications': { createNotification: async () => ({ success: true }) },
    '@/lib/bhyt-notifications': {
      notifyReceptionistsOfBhytVerificationNeeded: async () => ({ notifiedCount: 0 }),
    },
    '@/lib/prisma': {
      user: { findUnique: async query => {
        state.reads.push(query);
        if (failRead) throw new Error('Simulated database failure');
        return missingUser ? null : {
          id: 1, role, status, fullName: 'Lê Thị Mai', dob: '2002-05-06', gender: 'Nữ', address: 'Hà Nội',
          passwordHash: 'private-test-value', patientProfile: state.profile,
        };
      } },
      invoice: { findMany: async query => {
        state.reads.push(query);
        return state.invoices.filter(invoice => invoice.patientId === query.where.patientId && invoice.insuranceAmount > query.where.insuranceAmount.gt);
      } },
      patientProfile: { upsert: async query => {
        state.writes.push(query);
        state.profile = state.profile ? { ...state.profile, ...query.update } : { ...query.create };
        return { bhyt: state.profile.bhyt, insurance: state.profile.insurance, insuranceGroup: state.profile.insuranceGroup };
      } },
    },
  });
  return { actions, state };
}

function invoice(id, date, status, total, insurance, patient = total - insurance) {
  return {
    id, patientId: 1, invoiceCode: `HD${id}`, status, totalAmount: total, insuranceAmount: insurance, finalAmount: patient,
    createdAt: new Date('2025-03-01T00:00:00Z'),
    appointment: { bookingDate: date, room: 'Phòng khám Nội', specialty: 'Nội tổng quát' },
    doctor: { fullName: 'Bác sĩ Mai' }, items: [{ name: 'Khám chuyên khoa' }],
  };
}

for (const userId of ['', 'invalid', '-1', '0', '1.5']) {
  test(`insurance read and write reject invalid session ID ${userId || '(missing)'}`, async () => {
    const { actions, state } = setup({ userId });
    assert.equal((await actions.getInsuranceData()).code, 'AUTH_REQUIRED');
    assert.equal((await actions.updatePatientInsurance({ cardNumber: '1234567890', registrationPlace: '' })).code, 'AUTH_REQUIRED');
    assert.equal(state.reads.length, 0);
    assert.equal(state.writes.length, 0);
  });
}

test('inactive, deleted and staff accounts cannot read or change patient insurance', async () => {
  for (const options of [{ missingUser: true }, { status: 'Khóa' }, { role: 'DOCTOR' }, { role: 'ADMIN' }, { role: 'RECEPTIONIST' }]) {
    const { actions, state } = setup(options);
    assert.equal((await actions.getInsuranceData()).success, false);
    assert.equal((await actions.updatePatientInsurance({ cardNumber: '1234567890', registrationPlace: '' })).success, false);
    assert.equal(state.writes.length, 0);
  }
});

test('missing insurance returns the real patient and an empty state without creating data', async () => {
  const { actions, state } = setup();
  const result = await actions.getInsuranceData(2025);
  assert.equal(result.success, true);
  assert.equal(result.data.patientInfo.name, 'Lê Thị Mai');
  assert.deepEqual(result.data.insuranceInfo, { cardNumber: '', registrationPlace: '', groupCode: '', groupLabel: '', coveragePercent: null });
  assert.deepEqual(result.data.usageHistory, []);
  assert.equal(result.data.overview.totalCost, 0);
  assert.equal(result.data.overview.coverageRatio, 0);
  assert.equal(state.writes.length, 0);
  assert.ok(!JSON.stringify(result).includes('private-test-value'));
});

test('usage history is scoped to the current patient, handles both date formats and totals paid invoices only', async () => {
  const { actions, state } = setup();
  state.invoices = [
    invoice(1, '2025-01-02', 'Đã thanh toán', 100000, 40000),
    invoice(2, '03/01/2025', 'Chưa thanh toán', 200000, 100000),
    invoice(3, '04/01/2025', 'Hủy', 1000000, 800000),
    invoice(4, '2/2/2025', 'ĐÃ THANH TOÁN', 300000, 50000),
    { ...invoice(5, '', 'Đã thanh toán', 100000, 20000), appointment: null, createdAt: new Date('2024-12-31T18:00:00Z') },
    invoice(6, '31/12/2024', 'Đã thanh toán', 500000, 200000),
    { ...invoice(7, '01/01/2025', 'Đã thanh toán', 9000000, 8000000), patientId: 2 },
    invoice(8, '01/01/2025', 'Đã thanh toán', 100000, 0),
  ];
  const result = await actions.getInsuranceData(2025);
  assert.equal(result.success, true);
  assert.deepEqual(result.data.usageHistory.map(item => item.id), [4, 3, 2, 1, 5]);
  assert.equal(result.data.usageHistory.at(-1).date, '2025-01-01');
  assert.deepEqual(result.data.overview, { year: 2025, totalCost: 500000, insuranceDeduction: 110000, patientPaid: 390000, paidCount: 3, coverageRatio: 22 });
  assert.ok(result.data.years.includes(2024));
  const previousYear = await actions.getInsuranceData(2024);
  assert.deepEqual(previousYear.data.usageHistory.map(item => item.id), [6]);
  assert.equal(previousYear.data.overview.totalCost, 500000);
});

test('the selected year and empty years are validated without fabricating history', async () => {
  const { actions } = setup();
  for (const year of [NaN, 2025.5, '2025', 10000]) assert.equal((await actions.getInsuranceData(year)).code, 'VALIDATION');
  const result = await actions.getInsuranceData(2024);
  assert.equal(result.success, true);
  assert.deepEqual(result.data.usageHistory, []);
  assert.ok(result.data.years.includes(2024));
});

test('saving insurance persists to the current patient and preserves the existing profile and invoice amounts', async () => {
  const { actions, state } = setup({ profile: { patientCode: 'BN001', cccd: '0123456789', noShowCount: 2, bhyt: null, insurance: null } });
  state.invoices = [invoice(1, '01/01/2025', 'Đã thanh toán', 100000, 20000)];
  const invoicesBefore = JSON.stringify(state.invoices);
  const result = await actions.updatePatientInsurance({ cardNumber: ' hs-401 1234567890 ', registrationPlace: '  Bệnh viện A  ', patientId: 2, insuranceAmount: 9999999 });
  assert.equal(result.success, true);
  assert.deepEqual(state.writes[0].where, { userId: 1 });
  assert.equal(state.profile.patientCode, 'BN001');
  assert.equal(state.profile.cccd, '0123456789');
  assert.equal(state.profile.noShowCount, 2);
  assert.equal(JSON.stringify(state.invoices), invoicesBefore);
  const reloaded = await actions.getInsuranceData(2025);
  assert.deepEqual(reloaded.data.insuranceInfo, { cardNumber: 'HS4011234567890', registrationPlace: 'Bệnh viện A', groupCode: '', groupLabel: '', coveragePercent: null });
  assert.ok(state.invalidated.includes('/patient/payments/insurance'));
});

test('insurance can be added to a patient with no profile', async () => {
  const { actions, state } = setup();
  assert.equal((await actions.updatePatientInsurance({ cardNumber: '1234567890', registrationPlace: '' })).success, true);
  assert.deepEqual(state.writes[0].create, { userId: 1, bhyt: '1234567890', insurance: null, insuranceGroup: null });
  assert.equal((await actions.getInsuranceData()).data.insuranceInfo.cardNumber, '1234567890');
});

test('invalid insurance input never writes to the database', async () => {
  const { actions, state } = setup();
  for (const input of [null, {}, { cardNumber: 123, registrationPlace: '' }, { cardNumber: ' ', registrationPlace: '' }, { cardNumber: 'A'.repeat(31), registrationPlace: '' }, { cardNumber: '<script>', registrationPlace: '' }, { cardNumber: '1234567890', registrationPlace: 'A'.repeat(101) }]) {
    assert.equal((await actions.updatePatientInsurance(input)).code, 'VALIDATION');
  }
  assert.equal(state.writes.length, 0);
});

test('database failures produce a retryable error', async () => {
  const { actions } = setup({ failRead: true });
  assert.equal((await actions.getInsuranceData()).code, 'SERVER_ERROR');
});

test('the page renders the real patient, an empty insurance state and retry controls on failure', async () => {
  const react = requireDependency('react');
  const { renderToStaticMarkup } = requireDependency('react-dom/server');
  const { actions } = setup();
  const client = loadModule('app/patient/payments/insurance/InsuranceClient.tsx', {
    'next/navigation': { useRouter: () => ({ replace() {} }) },
    '@/app/patient/Sidebar': () => null,
    '@/components/PatientAccount': patientAccount,
    '@/components/NotificationBell': () => null,
    '@/lib/notifications-client': { notifyNotificationsUpdated: () => {} },
    '@/lib/booking-utils': dates,
    '@/lib/insurance-benefits': benefits,
    './actions': actions,
  });
  const html = renderToStaticMarkup(react.createElement(client.default, { initialResult: await actions.getInsuranceData(2025) }));
  assert.ok(html.includes('Lê Thị Mai'));
  assert.ok(html.includes('Chưa khai báo thẻ bảo hiểm y tế'));
  assert.ok(html.includes('Thêm thẻ BHYT'));
  assert.ok(!html.includes('Nguyễn Văn An'));
  assert.ok(!html.includes('qrserver.com'));
  const failure = renderToStaticMarkup(react.createElement(client.default, { initialResult: { success: false, code: 'SERVER_ERROR', message: 'Không thể tải dữ liệu' } }));
  assert.ok(failure.includes('role="alert"'));
  assert.ok(failure.includes('Thử lại'));
});

test('the server page redirects guests and staff before rendering patient data', async () => {
  for (const [code, destination] of [['AUTH_REQUIRED', '/login'], ['FORBIDDEN', '/landing']]) {
    const page = loadModule('app/patient/payments/insurance/page.tsx', {
      'next/navigation': { redirect: path => { throw new Error(`redirect:${path}`); } },
      './actions': { getInsuranceData: async () => ({ success: false, code, message: 'Access denied' }) },
      './InsuranceClient': () => null,
    });
    assert.equal(page.dynamic, 'force-dynamic');
    await assert.rejects(() => page.default(), new RegExp(`redirect:${destination}`));
  }
});

test('CSV export uses the selected patient history and escapes spreadsheet formulas', async () => {
  const { actions, state } = setup();
  state.invoices = [invoice(1, '01/01/2025', 'Đã thanh toán', 100000, 20000)];
  state.invoices[0].doctor.fullName = ' =HYPERLINK("test")';
  const result = await actions.getInsuranceData(2025);
  const react = requireDependency('react');
  const client = loadModule('app/patient/payments/insurance/InsuranceClient.tsx', {
    react: { ...react, useState: initial => [initial, () => {}] },
    'next/navigation': { useRouter: () => ({ replace() {} }) },
    '@/app/patient/Sidebar': () => null,
    '@/components/PatientAccount': patientAccount,
    '@/components/NotificationBell': () => null,
    '@/lib/notifications-client': { notifyNotificationsUpdated: () => {} },
    '@/lib/booking-utils': dates,
    '@/lib/insurance-benefits': benefits,
    './actions': actions,
  });
  function findButton(element) {
    if (!element || typeof element !== 'object') return null;
    const children = element.props?.children;
    const parts = Array.isArray(children) ? children : [children];
    if (element.type === 'button' && parts.includes('Xuất lịch sử CSV')) return element;
    return parts.map(findButton).find(Boolean);
  }
  const button = findButton(client.default({ initialResult: result }));
  assert.ok(button);
  const previousDocument = globalThis.document;
  const createURL = URL.createObjectURL;
  const revokeURL = URL.revokeObjectURL;
  let blob;
  let downloaded = false;
  const link = { click: () => { downloaded = true; } };
  globalThis.document = { createElement: () => link };
  URL.createObjectURL = value => { blob = value; return 'blob:test'; };
  URL.revokeObjectURL = () => {};
  try {
    button.props.onClick();
    assert.equal(downloaded, true);
    assert.equal(link.download, 'lich-su-bhyt-2025.csv');
    const csv = await blob.text();
    assert.ok(csv.includes('"HD1"'));
    assert.ok(csv.includes('"20000"'));
    assert.ok(csv.includes("\"' =HYPERLINK(\"\"test\"\")\""));
  } finally {
    globalThis.document = previousDocument;
    URL.createObjectURL = createURL;
    URL.revokeObjectURL = revokeURL;
  }
});

test('near-poor and social-pension entitlements change on 1 January 2026', () => {
  assert.equal(benefits.getInsuranceBenefit('NEAR_POOR_HOUSEHOLD', '2025-12-31').coveragePercent, 95);
  assert.equal(benefits.getInsuranceBenefit('NEAR_POOR_HOUSEHOLD', '2026-01-01').coveragePercent, 100);
  assert.equal(benefits.getInsuranceBenefit('SOCIAL_PENSION_75', '2025-12-31').coveragePercent, 80);
  assert.equal(benefits.getInsuranceBenefit('SOCIAL_PENSION_75', '2026-01-01').coveragePercent, 100);
  assert.equal(benefits.getInsuranceBenefit('PENSIONER', '2026-12-16').coveragePercent, 95);
  assert.equal(benefits.getInsuranceBenefit('STUDENT', '2026-12-16').coveragePercent, 80);
  assert.equal(benefits.getInsuranceBenefit('CHILD_UNDER_6', '2026-12-16').coveragePercent, 100);
  assert.equal(benefits.getInsuranceBenefit('unknown', '2026-12-16'), null);
});

test('the server persists the participant group and determines its entitlement after reload', async () => {
  for (const [groupCode, coveragePercent] of [['STUDENT', 80], ['PENSIONER', 95], ['NEAR_POOR_HOUSEHOLD', 100]]) {
    const { actions, state } = setup();
    const result = await actions.updatePatientInsurance({ cardNumber: '1234567890', registrationPlace: 'Bệnh viện A', groupCode });
    assert.equal(result.success, true);
    assert.equal(state.profile.insuranceGroup, groupCode);
    assert.equal(result.data.coveragePercent, coveragePercent);
    const reloaded = await actions.getInsuranceData();
    assert.equal(reloaded.data.insuranceInfo.groupCode, groupCode);
    assert.equal(reloaded.data.insuranceInfo.coveragePercent, coveragePercent);
  }
});

test('invalid groups and client-selected percentages cannot be stored', async () => {
  const { actions, state } = setup();
  for (const extra of [{ groupCode: 'unknown' }, { groupCode: 100 }, { groupCode: 'STUDENT', coveragePercent: 100 }]) {
    const result = await actions.updatePatientInsurance({ cardNumber: '1234567890', registrationPlace: '', ...extra });
    assert.equal(result.code, 'VALIDATION');
  }
  assert.equal(state.writes.length, 0);
});

test('saving from a legacy client preserves a stored participant group', async () => {
  const { actions, state } = setup({ profile: { bhyt: '1234567890', insurance: '', insuranceGroup: 'PENSIONER' } });
  const result = await actions.updatePatientInsurance({ cardNumber: '1234567890', registrationPlace: 'Bệnh viện B' });
  assert.equal(result.success, true);
  assert.equal(state.profile.insuranceGroup, 'PENSIONER');
  assert.equal(result.data.coveragePercent, 95);
});

test('the card editor derives a read-only percentage from the selected group', async () => {
  const { actions } = setup();
  const result = await actions.getInsuranceData();
  const react = requireDependency('react');
  let stateIndex = 0;
  const client = loadModule('app/patient/payments/insurance/InsuranceClient.tsx', {
    react: { ...react, useState: initial => {
      const index = stateIndex++;
      const value = index === 3 ? true : index === 6 ? { cardNumber: '1234567890', registrationPlace: '', groupCode: 'STUDENT' } : initial;
      return [value, () => {}];
    } },
    'next/navigation': { useRouter: () => ({ replace() {} }) },
    '@/app/patient/Sidebar': () => null,
    '@/components/PatientAccount': patientAccount,
    '@/components/NotificationBell': () => null,
    '@/lib/notifications-client': { notifyNotificationsUpdated: () => {} },
    '@/lib/booking-utils': dates,
    '@/lib/insurance-benefits': benefits,
    './actions': actions,
  });
  function find(element, predicate) {
    if (Array.isArray(element)) return element.flatMap(child => find(child, predicate));
    if (!element || typeof element !== 'object') return [];
    return [...(predicate(element) ? [element] : []), ...find(element.props?.children, predicate)];
  }
  const tree = client.default({ initialResult: result });
  const percentage = find(tree, element => element.type === 'output');
  assert.equal(percentage.length, 1);
  assert.equal(percentage[0].props.children, '80%');
  assert.equal(find(tree, element => ['input', 'select'].includes(element.type) && element.props.name === 'coveragePercent').length, 0);
  assert.equal(find(tree, element => element.type === 'select' && element.props.name === 'groupCode').length, 1);
});
