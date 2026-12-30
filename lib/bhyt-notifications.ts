import prisma from '@/lib/prisma';
import { vietnamDateTime } from '@/lib/booking-utils';
import { getInsuranceBenefit } from '@/lib/insurance-benefits';
import {
  getPatientBhytVerificationsMap,
  normalizeBhytCardNumber,
  resolveBhytVerificationStatus,
} from '@/lib/insurance-verification';

export interface PendingBhytRequestItem {
  patientId: number;
  patientCode: string;
  patientName: string;
  phone: string;
  bhytCode: string;
  registrationPlace: string;
  groupCode: string;
  groupLabel: string;
  coveragePercent: number;
  updatedAt: string | null;
  link: string;
}

/**
 * Gửi thông báo cho toàn bộ Lễ tân đang hoạt động khi bệnh nhân thêm mới
 * hoặc thay đổi thẻ BHYT / nhóm đối tượng mức hưởng % cần xác minh tại quầy.
 */
export async function notifyReceptionistsOfBhytVerificationNeeded(params: {
  patientId: number;
  patientName: string;
  patientCode?: string | null;
  cardNumber: string;
  groupCode?: string | null;
  coveragePercent?: number | null;
  groupLabel?: string | null;
  db?: typeof prisma;
}): Promise<{ notifiedCount: number }> {
  const db = params.db ?? prisma;
  if (!db?.user?.findMany || !db?.notification?.create) {
    return { notifiedCount: 0 };
  }

  const cleanCard = normalizeBhytCardNumber(params.cardNumber);
  if (!cleanCard) return { notifiedCount: 0 };

  const policyDate = vietnamDateTime().date;
  const benefit = getInsuranceBenefit(params.groupCode, policyDate);
  const coveragePercent =
    typeof params.coveragePercent === 'number' && params.coveragePercent > 0
      ? params.coveragePercent
      : (benefit?.coveragePercent ?? 80);
  const groupLabel =
    (params.groupLabel || '').trim() ||
    benefit?.label ||
    'Mức hưởng BHYT tiêu chuẩn (80%)';

  const patientCode =
    params.patientCode && params.patientCode !== 'BN-NEW'
      ? params.patientCode.trim()
      : `BN${params.patientId.toString().padStart(4, '0')}`;
  const patientName = (params.patientName || 'Bệnh nhân').trim() || 'Bệnh nhân';
  const percentTag = `${coveragePercent}%`;
  const deepLink = `/receptionist/insurance?q=${encodeURIComponent(patientCode || cleanCard)}`;

  const receptionists = await db.user.findMany({
    where: {
      role: 'RECEPTIONIST',
      status: 'Hoạt động',
    },
    select: { id: true },
  });

  if (receptionists.length === 0) return { notifiedCount: 0 };

  const title = 'Yêu cầu xác nhận mức hưởng BHYT';
  const message = `Bệnh nhân ${patientName} (${patientCode}) cần xác minh thẻ BHYT ${cleanCard} — ${groupLabel} (mức hưởng đề nghị ${percentTag}). Nhấn để kiểm tra và xác nhận tại quầy.`;

  let notifiedCount = 0;

  for (const rec of receptionists) {
    const existing = db.notification.findFirst
      ? await db.notification.findFirst({
          where: {
            userId: rec.id,
            type: 'INSURANCE',
            AND: [
              { message: { contains: patientCode } },
              { message: { contains: cleanCard } },
              { message: { contains: percentTag } },
            ],
          },
          select: { id: true },
        })
      : null;

    if (existing) continue;

    await db.notification.create({
      data: {
        userId: rec.id,
        title,
        message,
        type: 'INSURANCE',
        link: deepLink,
      },
    });
    notifiedCount++;
  }

  return { notifiedCount };
}

/**
 * Lấy danh sách bệnh nhân hiện đang có thẻ BHYT ở trạng thái PENDING (chờ xác nhận mức hưởng %).
 */
export async function getPendingBhytVerificationRequests(
  db: typeof prisma = prisma
): Promise<PendingBhytRequestItem[]> {
  if (!db?.user?.findMany) return [];

  const patients = await db.user.findMany({
    where: {
      role: 'PATIENT',
      patientProfile: {
        bhyt: { not: null },
      },
    },
    select: {
      id: true,
      fullName: true,
      phone: true,
      updatedAt: true,
      patientProfile: {
        select: {
          patientCode: true,
          bhyt: true,
          insurance: true,
          insuranceGroup: true,
        },
      },
    },
    orderBy: { updatedAt: 'desc' },
    take: 50,
  });

  const withCard = patients.filter((p) => Boolean(p.patientProfile?.bhyt?.trim()));
  if (withCard.length === 0) return [];

  const verifyMap = await getPatientBhytVerificationsMap(
    withCard.map((p) => p.id),
    db
  );
  const policyDate = vietnamDateTime().date;

  const pending: PendingBhytRequestItem[] = [];

  for (const p of withCard) {
    const verifyRecord = verifyMap.get(p.id) || null;
    const status = resolveBhytVerificationStatus(p.patientProfile, verifyRecord);
    if (status !== 'PENDING') continue;

    const benefit = getInsuranceBenefit(p.patientProfile?.insuranceGroup, policyDate);
    const patientCode =
      p.patientProfile?.patientCode && p.patientProfile.patientCode !== 'BN-NEW'
        ? p.patientProfile.patientCode
        : `BN${p.id.toString().padStart(4, '0')}`;
    const bhytCode = normalizeBhytCardNumber(p.patientProfile?.bhyt);
    if (!bhytCode) continue;

    pending.push({
      patientId: p.id,
      patientCode,
      patientName: p.fullName,
      phone: p.phone || 'Chưa cập nhật',
      bhytCode,
      registrationPlace: p.patientProfile?.insurance || '',
      groupCode: p.patientProfile?.insuranceGroup || '',
      groupLabel: benefit?.label || 'Mức hưởng BHYT tiêu chuẩn (80%)',
      coveragePercent: benefit?.coveragePercent ?? 80,
      updatedAt: verifyRecord?.updatedAt || (p.updatedAt ? p.updatedAt.toISOString() : null),
      link: `/receptionist/insurance?q=${encodeURIComponent(patientCode || bhytCode)}`,
    });
  }

  return pending;
}

/**
 * Tự động đồng bộ 1 lần các thông báo BHYT chờ xác nhận mức hưởng % cho một tài khoản lễ tân.
 */
export async function syncPendingBhytNotificationsForReceptionist(params: {
  receptionistId: number;
  db?: typeof prisma;
}): Promise<{ createdCount: number; pendingRequests: PendingBhytRequestItem[] }> {
  const db = params.db ?? prisma;
  if (
    !Number.isSafeInteger(params.receptionistId) ||
    params.receptionistId <= 0 ||
    !db?.notification?.create
  ) {
    return { createdCount: 0, pendingRequests: [] };
  }

  const pendingRequests = await getPendingBhytVerificationRequests(db);
  if (pendingRequests.length === 0) {
    return { createdCount: 0, pendingRequests };
  }

  // Tải 1 lần các thông báo INSURANCE hiện có của lễ tân để tránh N+1 query tới TiDB
  const existingMessages: string[] = db.notification.findMany
    ? (
        await db.notification.findMany({
          where: {
            userId: params.receptionistId,
            type: 'INSURANCE',
          },
          select: { message: true },
        })
      ).map((n) => n.message)
    : [];

  const toCreate: {
    userId: number;
    title: string;
    message: string;
    type: string;
    link: string;
  }[] = [];

  for (const item of pendingRequests) {
    const percentTag = `${item.coveragePercent}%`;
    const alreadyExists =
      existingMessages.length > 0
        ? existingMessages.some(
            (msg) =>
              msg.includes(item.patientCode) &&
              msg.includes(item.bhytCode) &&
              msg.includes(percentTag)
          )
        : db.notification.findFirst
          ? Boolean(
              await db.notification.findFirst({
                where: {
                  userId: params.receptionistId,
                  type: 'INSURANCE',
                  AND: [
                    { message: { contains: item.patientCode } },
                    { message: { contains: item.bhytCode } },
                    { message: { contains: percentTag } },
                  ],
                },
                select: { id: true },
              })
            )
          : false;

    if (alreadyExists) continue;

    toCreate.push({
      userId: params.receptionistId,
      title: 'Yêu cầu xác nhận mức hưởng BHYT',
      message: `Bệnh nhân ${item.patientName} (${item.patientCode}) cần xác minh thẻ BHYT ${item.bhytCode} — ${item.groupLabel} (mức hưởng đề nghị ${percentTag}). Nhấn để kiểm tra và xác nhận tại quầy.`,
      type: 'INSURANCE',
      link: item.link,
    });
  }

  if (toCreate.length > 0) {
    if (db.notification.createMany) {
      await db.notification.createMany({ data: toCreate });
    } else {
      for (const data of toCreate) {
        await db.notification.create({ data });
      }
    }
  }

  return { createdCount: toCreate.length, pendingRequests };
}
