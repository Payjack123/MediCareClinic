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

const bloodTypeMod = loadModule('lib/blood-type.ts');
const bookingUtilsMod = loadModule('lib/booking-utils.ts');
const queueRulesMod = loadModule('lib/queue-rules.ts');

test('lib/blood-type normalizes standard blood types and computes Rh factor accurately', () => {
  assert.equal(bloodTypeMod.normalizeBloodTypeInput(' o+ '), 'O+');
  assert.equal(bloodTypeMod.normalizeBloodTypeInput('ab -'), 'AB-');
  assert.equal(bloodTypeMod.normalizeBloodTypeInput('Chưa xác định'), '');
  assert.equal(bloodTypeMod.normalizeBloodTypeInput('Chưa cập nhật'), '');
  assert.equal(bloodTypeMod.normalizeBloodTypeInput(null), '');

  assert.equal(bloodTypeMod.resolveBloodTypeForStorage('a-'), 'A-');
  assert.equal(bloodTypeMod.resolveBloodTypeForStorage(''), 'Chưa xác định');

  assert.equal(bloodTypeMod.getRhFactorLabel('O+'), 'Dương tính');
  assert.equal(bloodTypeMod.getRhFactorLabel('AB-'), 'Âm tính');
  assert.equal(bloodTypeMod.getRhFactorLabel('Chưa xác định'), 'Chưa xác định');
  assert.equal(bloodTypeMod.getRhFactorShortLabel('B+'), 'Rh Dương (+)');
  assert.equal(bloodTypeMod.getRhFactorShortLabel('A-'), 'Rh Âm (-)');
  assert.equal(bloodTypeMod.getRhFactorShortLabel(''), 'ABO / Rh');
});

test('doctor createDoctorMedicalRecord syncs bloodType directly to patient HealthMetric and patient records reads it back', async () => {
  const healthMetricsByPatient = new Map();
  const revalidatedPaths = [];

  const mockPrisma = {
    user: {
      findUnique: async ({ where }) => {
        if (where.id === 10) {
          return {
            id: 10,
            fullName: 'BS. Nguyễn Văn A',
            doctorProfile: { specialty: { name: 'Nội tổng quát' }, department: null },
          };
        }
        if (where.id === 55) {
          return {
            id: 55,
            fullName: 'Trần Thị B',
            dob: '1996-04-12',
            gender: 'Nữ',
            phone: '0901234567',
            email: 'b@example.com',
            address: 'Hà Nội',
            avatar: null,
            patientProfile: { patientCode: 'BN000055', bhyt: null, insurance: null },
            healthMetric: healthMetricsByPatient.get(55) || null,
            examinationsAsPatient: [],
            prescriptions: [],
            labTests: [],
            appointmentsAsPatient: [],
          };
        }
        return null;
      },
    },
    appointment: {
      findFirst: async () => null,
      create: async ({ data }) => ({ id: 901, ...data }),
    },
    examination: {
      findFirst: async () => null,
      create: async ({ data }) => ({ id: 701, createdAt: new Date('2026-12-29T02:00:00Z'), ...data }),
    },
    healthMetric: {
      upsert: async ({ where, update, create }) => {
        const existing = healthMetricsByPatient.get(where.patientId);
        const next = existing
          ? {
              ...existing,
              ...Object.fromEntries(Object.entries(update).filter(([, v]) => v !== undefined)),
            }
          : { id: 1, ...create };
        healthMetricsByPatient.set(where.patientId, next);
        return next;
      },
    },
  };

  const doctorCreateActions = loadModule('app/doctor/records/create/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': {
      cookies: async () => ({ get: (key) => (key === 'user_id' ? { value: '10' } : undefined) }),
    },
    'next/cache': {
      revalidatePath: (p) => revalidatedPaths.push(p),
    },
    '@/app/actions/notifications': {
      createNotification: async () => {},
    },
    '@/lib/follow-up-notifications': {
      notifyFollowUpScheduled: async () => ({ notifiedPatient: false, notifiedDoctor: false }),
    },
    '@/lib/examination-completion': {
      completeExaminationByAppointmentOrPatient: async () => {},
    },
    '@/lib/clinical-guard': {
      ACTIVE_CLINICAL_APPOINTMENT_STATUSES: ['ĐANG KHÁM', 'Đang khám', 'ĐÃ CẤP SỐ', 'ĐÃ XÁC NHẬN'],
      validateDoctorClinicalAccess: async ({ patientId, doctorId }) => ({
        allowed: true,
        appointment: {
          id: 901,
          patientId,
          doctorId,
          bookingDate: '29/12/2026',
          bookingTime: '09:00',
          status: 'ĐANG KHÁM',
          reason: 'Khám định kỳ',
          createdAt: new Date('2026-12-29T02:00:00Z'),
        },
      }),
    },
    '@/lib/booking-utils': bookingUtilsMod,
    '@/lib/appointment-overdue': {
      syncOverdueAppointmentsAndNotify: async () => ({ markedOverdue: 0 }),
    },
    '@/lib/queue-rules': queueRulesMod,
    '@/lib/code-generator': {
      generateUniqueRecordCode: async () => 'BA-2612-0001',
      withUniqueCodeRetry: async (gen, op) => op(await gen(0), 0),
    },
    '@/lib/blood-type': bloodTypeMod,
  });

  const patientRecordsActions = loadModule('app/patient/records/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': {
      cookies: async () => ({ get: (key) => (key === 'user_id' ? { value: '55' } : undefined) }),
    },
    '@/lib/code-generator': {
      generateUniquePatientCode: async () => 'BN000055',
      withUniqueCodeRetry: async (gen, op) => op(await gen(0), 0),
    },
    '@/lib/blood-type': bloodTypeMod,
  });

  // 1. Initially patient has no HealthMetric -> unknown blood type
  const initBefore = await doctorCreateActions.getInitialCreateData(55);
  assert.equal(initBefore.success, true);
  assert.equal(initBefore.data.patient.bloodType, 'Chưa xác định');

  const patientBefore = await patientRecordsActions.getPatientMedicalRecordsData();
  assert.equal(patientBefore.success, true);
  assert.equal(patientBefore.data.patientInfo.bloodType, 'Chưa xác định');
  assert.equal(patientBefore.data.patientInfo.rhFactor, 'Chưa xác định');

  // 2. Doctor saves medical record with bloodType = 'AB-' and vitals
  const saveRes = await doctorCreateActions.createDoctorMedicalRecord({
    patientId: 55,
    reason: 'Khám định kỳ',
    symptoms: 'Mệt nhẹ',
    diagnosis: 'Sức khỏe ổn định',
    vitals: {
      bloodPressure: '118/76',
      heartRate: '72',
      temperature: '36.7',
      spO2: '99',
      weight: '60',
      height: '165',
      bloodType: 'ab-',
    },
  });
  assert.equal(saveRes.success, true);
  assert.equal(healthMetricsByPatient.get(55).bloodType, 'AB-');
  assert.equal(healthMetricsByPatient.get(55).bmi, 22);
  assert.ok(revalidatedPaths.includes('/patient/records'));
  assert.ok(revalidatedPaths.includes('/patient/dashboard'));
  assert.ok(revalidatedPaths.includes('/doctor/patients/55'));

  // 3. Patient records immediately sees AB- and Rh Âm tính
  const patientAfter = await patientRecordsActions.getPatientMedicalRecordsData();
  assert.equal(patientAfter.success, true);
  assert.equal(patientAfter.data.patientInfo.bloodType, 'AB-');
  assert.equal(patientAfter.data.patientInfo.rhFactor, 'Âm tính');

  // 4. Subsequent doctor create page pre-fills AB-
  const initAfter = await doctorCreateActions.getInitialCreateData(55);
  assert.equal(initAfter.success, true);
  assert.equal(initAfter.data.patient.bloodType, 'AB-');

  // 5. Updating another record without vitals.bloodType preserves existing AB-
  const saveWithoutBloodType = await doctorCreateActions.createDoctorMedicalRecord({
    patientId: 55,
    reason: 'Tái khám',
    symptoms: 'Ổn định',
    diagnosis: 'Bình thường',
    vitals: {
      bloodPressure: '120/80',
    },
  });
  assert.equal(saveWithoutBloodType.success, true);
  assert.equal(healthMetricsByPatient.get(55).bloodType, 'AB-');
});

test('doctor record detail does not fake O+ when patient bloodType is unset and reflects updated value', async () => {
  let storedBloodType = null;
  const mockPrisma = {
    examination: {
      findUnique: async () => ({
        id: 701,
        recordCode: 'BA-2612-0001',
        patientId: 55,
        doctorId: 10,
        symptoms: 'Ho',
        diagnosis: 'Viêm họng',
        treatment: 'Nghỉ ngơi',
        notes: '',
        createdAt: new Date('2026-12-29T02:00:00Z'),
        appointment: { reason: 'Ho kéo dài' },
        doctor: {
          fullName: 'BS. Nguyễn Văn A',
          doctorProfile: { specialty: { name: 'Nội' }, department: null },
        },
        patient: {
          fullName: 'Trần Thị B',
          dob: '1996-04-12',
          gender: 'Nữ',
          phone: '0901234567',
          address: 'Hà Nội',
          patientProfile: { patientCode: 'BN000055', cccd: '001196000123' },
          healthMetric: storedBloodType ? { bloodType: storedBloodType } : null,
          prescriptions: [],
          labTests: [],
          examinationsAsPatient: [],
        },
      }),
    },
  };

  const detailActions = loadModule('app/doctor/records/detail/actions.ts', {
    '@/lib/prisma': { __esModule: true, default: mockPrisma },
    'next/headers': {
      cookies: async () => ({ get: (key) => (key === 'user_id' ? { value: '10' } : undefined) }),
    },
    '@/lib/blood-type': bloodTypeMod,
    '@/lib/clinical-guard': {
      validateDoctorClinicalAccess: async () => ({
        allowed: false,
        appointment: null,
        message: 'Bệnh nhân chưa có lượt khám mới hợp lệ với bạn.',
      }),
    },
  });

  const before = await detailActions.getDoctorMedicalRecordById(701);
  assert.equal(before.success, true);
  assert.equal(before.data.bloodType, 'Chưa xác định');
  assert.equal(before.data.vitals.bloodType, 'Chưa xác định');

  storedBloodType = 'O+';
  const after = await detailActions.getDoctorMedicalRecordById(701);
  assert.equal(after.success, true);
  assert.equal(after.data.bloodType, 'O+');
  assert.equal(after.data.vitals.bloodType, 'O+');
});
