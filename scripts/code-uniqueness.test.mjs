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

const codeGen = loadModule('lib/code-generator.ts', {
  '@/lib/prisma': { __esModule: true, default: {} },
});

function createP2002(target) {
  const err = new Error('Unique constraint failed');
  err.code = 'P2002';
  err.meta = { target };
  return err;
}

test('withUniqueCodeRetry retries on P2002 matching fieldHint and succeeds on next attempt', async () => {
  const tried = [];
  const result = await codeGen.withUniqueCodeRetry(
    (attempt) => `BS000${attempt + 1}`,
    async (code, attempt) => {
      tried.push(code);
      if (attempt < 2) throw createP2002('DoctorProfile_doctorCode_key');
      return { doctorCode: code };
    },
    'doctorCode'
  );
  assert.deepEqual(tried, ['BS0001', 'BS0002', 'BS0003']);
  assert.deepEqual(result, { doctorCode: 'BS0003' });
});

test('withUniqueCodeRetry does not swallow P2002 from a different unique column (e.g. email)', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      codeGen.withUniqueCodeRetry(
        () => 'BN123456',
        async () => {
          calls++;
          throw createP2002(['email']);
        },
        'patientCode'
      ),
    (err) => err.code === 'P2002'
  );
  assert.equal(calls, 1);
});

test('generateAppointmentCode produces short deterministic LH + 8 hex chars for idempotency', () => {
  const code1 = codeGen.generateAppointmentCode(10, 'req-same-id');
  const code2 = codeGen.generateAppointmentCode(10, 'req-same-id');
  const code3 = codeGen.generateAppointmentCode(10, 'req-other-id');
  assert.match(code1, /^LH[A-F0-9]{8}$/);
  assert.equal(code1, code2);
  assert.notEqual(code1, code3);
});

test('generateUniquePatientCode generates 6-digit BN code and skips existing duplicates', async () => {
  let checks = 0;
  const mockDb = {
    patientProfile: {
      findUnique: async () => {
        checks++;
        return checks === 1 ? { id: 1 } : null;
      },
    },
  };
  const code = await codeGen.generateUniquePatientCode(mockDb);
  assert.match(code, /^BN\d{6}$/);
  assert.equal(checks, 2);
});

test('generateUniqueDoctorCode generates 6-digit BS code and skips existing duplicates', async () => {
  let checks = 0;
  const mockDb = {
    doctorProfile: {
      findUnique: async () => {
        checks++;
        return checks === 1 ? { id: 1 } : null;
      },
    },
  };
  const code = await codeGen.generateUniqueDoctorCode(mockDb);
  assert.match(code, /^BS\d{6}$/);
  assert.equal(checks, 2);
});

test('generateUniqueServiceCode allocates next sequential DV code after DV004', async () => {
  const existing = new Set(['DV001', 'DV002', 'DV003', 'DV004']);
  const mockDb = {
    service: {
      findUnique: async ({ where }) => (existing.has(where.serviceCode) ? { id: 1 } : null),
      findMany: async () => [...existing].map((serviceCode) => ({ serviceCode })),
    },
  };
  const code = await codeGen.generateUniqueServiceCode(mockDb);
  assert.equal(code, 'DV005');
});

test('generateUniqueRecordCode and generateUniqueLabTestCode increment cleanly per month', async () => {
  const fixedDate = new Date('2026-12-24T08:00:00Z');
  const existingRecords = new Set(['BA-2612-0001', 'BA-2612-0002']);
  const existingLabs = new Set(['XN-2612-0001']);
  const mockDb = {
    examination: {
      findMany: async () => [...existingRecords].map((recordCode) => ({ recordCode })),
      findUnique: async ({ where }) => (existingRecords.has(where.recordCode) ? { id: 1 } : null),
    },
    labTest: {
      findMany: async () => [...existingLabs].map((testCode) => ({ testCode })),
      findUnique: async ({ where }) => (existingLabs.has(where.testCode) ? { id: 1 } : null),
    },
  };
  assert.equal(await codeGen.generateUniqueRecordCode(mockDb, fixedDate), 'BA-2612-0003');
  assert.equal(await codeGen.generateUniqueLabTestCode(mockDb, fixedDate), 'XN-2612-0002');
});

test('generateUniquePrescriptionCode, generateUniqueInvoiceCode, and generateUniquePaymentRef avoid collisions', async () => {
  const takenInv = new Set(['HD015']);
  const mockDb = {
    prescription: { findUnique: async () => null },
    invoice: {
      findUnique: async ({ where }) =>
        where.invoiceCode && takenInv.has(where.invoiceCode) ? { id: 1 } : null,
    },
  };

  const rx = await codeGen.generateUniquePrescriptionCode(mockDb, new Date('2026-12-24T08:00:00Z'));
  assert.match(rx, /^DT-2612-\d{4}$/);

  const inv = await codeGen.generateUniqueInvoiceCode(mockDb, 15);
  assert.notEqual(inv, 'HD015');
  assert.match(inv, /^HD15-\d{4}$/);

  const ref = await codeGen.generateUniquePaymentRef(mockDb, 15);
  assert.match(ref, /^BL-\d{6}-015\d{4}$/);
});
