import prisma from '@/lib/prisma';

export type BhytVerificationStatus = 'NONE' | 'PENDING' | 'VERIFIED';

export interface PatientBhytVerificationRecord {
  status: Exclude<BhytVerificationStatus, 'NONE'>;
  cardNumber: string;
  groupCode: string;
  registrationPlace: string;
  updatedAt: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
}

export interface InvoiceBhytSnapshot {
  applied: boolean;
  cardNumber: string | null;
  groupCode: string | null;
  coveragePercent: number;
  groupLabel: string;
  lockedAt: string;
  source: 'AUTO_VERIFIED' | 'RECEPTIONIST_OVERRIDE' | 'NONE';
  approvedBy: string | null;
}

type SettingDbClient = Pick<typeof prisma, 'systemSetting'> & {
  systemLog?: typeof prisma.systemLog;
};

export const BHYT_VERIFY_KEY_PREFIX = 'bhyt_verify:';
export const INVOICE_BHYT_LOCK_KEY_PREFIX = 'invoice_bhyt_lock:';

export function bhytVerifySettingKey(patientId: number): string {
  return `${BHYT_VERIFY_KEY_PREFIX}${patientId}`;
}

export function invoiceBhytLockSettingKey(invoiceId: number): string {
  return `${INVOICE_BHYT_LOCK_KEY_PREFIX}${invoiceId}`;
}

export function normalizeBhytCardNumber(card: string | null | undefined): string {
  if (!card) return '';
  return card.replace(/[\s-]/g, '').trim().toUpperCase();
}

/**
 * Kiểm tra hồ sơ BHYT hiện tại của bệnh nhân có khớp chính xác với bản ghi đã được Lễ tân xác minh không.
 * Nếu bệnh nhân tự đổi mã thẻ hoặc tự nâng nhóm đối tượng (VD: từ 80% lên 100%) -> lập tức mất trạng thái VERIFIED.
 */
export function isBhytVerifiedForProfile(
  profile: { bhyt?: string | null; insuranceGroup?: string | null } | null | undefined,
  record: PatientBhytVerificationRecord | null | undefined
): boolean {
  const currentCard = normalizeBhytCardNumber(profile?.bhyt);
  if (!currentCard || !record || record.status !== 'VERIFIED') {
    return false;
  }
  const verifiedCard = normalizeBhytCardNumber(record.cardNumber);
  const currentGroup = (profile?.insuranceGroup || '').trim();
  const verifiedGroup = (record.groupCode || '').trim();
  return currentCard === verifiedCard && currentGroup === verifiedGroup;
}

export function resolveBhytVerificationStatus(
  profile: { bhyt?: string | null; insuranceGroup?: string | null } | null | undefined,
  record: PatientBhytVerificationRecord | null | undefined
): BhytVerificationStatus {
  const currentCard = normalizeBhytCardNumber(profile?.bhyt);
  if (!currentCard) return 'NONE';
  return isBhytVerifiedForProfile(profile, record) ? 'VERIFIED' : 'PENDING';
}

function parseJsonSafe<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function getPatientBhytVerification(
  patientId: number,
  db: Partial<SettingDbClient> = prisma
): Promise<PatientBhytVerificationRecord | null> {
  if (!db.systemSetting?.findUnique) return null;
  const row = await db.systemSetting.findUnique({
    where: { key: bhytVerifySettingKey(patientId) },
    select: { value: true },
  });
  return parseJsonSafe<PatientBhytVerificationRecord>(row?.value);
}

export async function getPatientBhytVerificationsMap(
  patientIds: number[],
  db: Partial<SettingDbClient> = prisma
): Promise<Map<number, PatientBhytVerificationRecord>> {
  const map = new Map<number, PatientBhytVerificationRecord>();
  const uniqueIds = [...new Set(patientIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (uniqueIds.length === 0 || !db.systemSetting?.findMany) return map;

  const keys = uniqueIds.map(bhytVerifySettingKey);
  const rows = await db.systemSetting.findMany({
    where: { key: { in: keys } },
    select: { key: true, value: true },
  });

  for (const row of rows) {
    const id = Number(row.key.slice(BHYT_VERIFY_KEY_PREFIX.length));
    const parsed = parseJsonSafe<PatientBhytVerificationRecord>(row.value);
    if (Number.isSafeInteger(id) && parsed) {
      map.set(id, parsed);
    }
  }
  return map;
}

export async function markPatientBhytPending(
  patientId: number,
  params: {
    cardNumber: string;
    groupCode?: string | null;
    registrationPlace?: string | null;
  },
  db: Partial<SettingDbClient> = prisma
): Promise<PatientBhytVerificationRecord> {
  const nowIso = new Date().toISOString();
  const record: PatientBhytVerificationRecord = {
    status: 'PENDING',
    cardNumber: normalizeBhytCardNumber(params.cardNumber),
    groupCode: (params.groupCode || '').trim(),
    registrationPlace: (params.registrationPlace || '').trim(),
    updatedAt: nowIso,
    verifiedAt: null,
    verifiedBy: null,
  };

  if (db.systemSetting?.upsert) {
    await db.systemSetting.upsert({
      where: { key: bhytVerifySettingKey(patientId) },
      create: {
        key: bhytVerifySettingKey(patientId),
        value: JSON.stringify(record),
        description: `Trạng thái xác minh BHYT của bệnh nhân #${patientId}`,
      },
      update: {
        value: JSON.stringify(record),
      },
    });
  }
  return record;
}

export async function markPatientBhytVerified(
  patientId: number,
  params: {
    cardNumber: string;
    groupCode?: string | null;
    registrationPlace?: string | null;
    verifiedBy: string;
  },
  db: Partial<SettingDbClient> = prisma
): Promise<PatientBhytVerificationRecord> {
  const nowIso = new Date().toISOString();
  const record: PatientBhytVerificationRecord = {
    status: 'VERIFIED',
    cardNumber: normalizeBhytCardNumber(params.cardNumber),
    groupCode: (params.groupCode || '').trim(),
    registrationPlace: (params.registrationPlace || '').trim(),
    updatedAt: nowIso,
    verifiedAt: nowIso,
    verifiedBy: params.verifiedBy.trim() || 'Lễ tân',
  };

  if (db.systemSetting?.upsert) {
    await db.systemSetting.upsert({
      where: { key: bhytVerifySettingKey(patientId) },
      create: {
        key: bhytVerifySettingKey(patientId),
        value: JSON.stringify(record),
        description: `Trạng thái xác minh BHYT của bệnh nhân #${patientId}`,
      },
      update: {
        value: JSON.stringify(record),
      },
    });
  }

  if (db.systemLog?.create) {
    await db.systemLog.create({
      data: {
        action: `Xác minh thẻ BHYT ${record.cardNumber}${record.groupCode ? ` (${record.groupCode})` : ''} cho bệnh nhân #${patientId}`,
        user: record.verifiedBy || 'Lễ tân',
      },
    });
  }

  return record;
}

export async function getInvoiceBhytSnapshot(
  invoiceId: number,
  db: Partial<SettingDbClient> = prisma
): Promise<InvoiceBhytSnapshot | null> {
  if (!db.systemSetting?.findUnique) return null;
  const row = await db.systemSetting.findUnique({
    where: { key: invoiceBhytLockSettingKey(invoiceId) },
    select: { value: true },
  });
  return parseJsonSafe<InvoiceBhytSnapshot>(row?.value);
}

export async function getInvoiceBhytSnapshotsMap(
  invoiceIds: number[],
  db: Partial<SettingDbClient> = prisma
): Promise<Map<number, InvoiceBhytSnapshot>> {
  const map = new Map<number, InvoiceBhytSnapshot>();
  const uniqueIds = [...new Set(invoiceIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (uniqueIds.length === 0 || !db.systemSetting?.findMany) return map;

  const keys = uniqueIds.map(invoiceBhytLockSettingKey);
  const rows = await db.systemSetting.findMany({
    where: { key: { in: keys } },
    select: { key: true, value: true },
  });

  for (const row of rows) {
    const id = Number(row.key.slice(INVOICE_BHYT_LOCK_KEY_PREFIX.length));
    const parsed = parseJsonSafe<InvoiceBhytSnapshot>(row.value);
    if (Number.isSafeInteger(id) && parsed) {
      map.set(id, parsed);
    }
  }
  return map;
}

export async function saveInvoiceBhytSnapshot(
  invoiceId: number,
  snapshot: InvoiceBhytSnapshot,
  db: Partial<SettingDbClient> = prisma
): Promise<void> {
  if (!db.systemSetting?.upsert) return;
  await db.systemSetting.upsert({
    where: { key: invoiceBhytLockSettingKey(invoiceId) },
    create: {
      key: invoiceBhytLockSettingKey(invoiceId),
      value: JSON.stringify(snapshot),
      description: `Khóa mức hưởng BHYT cố định cho hóa đơn #${invoiceId}`,
    },
    update: {
      value: JSON.stringify(snapshot),
    },
  });
}
