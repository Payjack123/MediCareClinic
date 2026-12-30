import prisma from '@/lib/prisma';
import { normalizeBookingDate, vietnamDateTime } from '@/lib/booking-utils';

export function formatFollowUpDateDisplay(
  rawDate: string | null | undefined
): { iso: string | null; display: string } | null {
  const trimmed = typeof rawDate === 'string' ? rawDate.trim() : '';
  if (!trimmed) return null;

  const iso = normalizeBookingDate(trimmed);
  if (iso) {
    return {
      iso,
      display: iso.split('-').reverse().join('/'),
    };
  }

  return {
    iso: null,
    display: trimmed,
  };
}

function cleanDoctorDisplayName(name: string | null | undefined): string {
  const cleaned = (name || '').replace(/^BS\.?\s*/i, '').trim();
  return cleaned || 'Bác sĩ';
}

function cleanPatientDisplayName(name: string | null | undefined): string {
  const cleaned = (name || '').trim();
  return cleaned || 'bệnh nhân';
}

/**
 * Tạo thông báo lịch tái khám cho bệnh nhân (và bác sĩ) với cơ chế chống trùng lặp
 * theo (userId, type='FOLLOW_UP', ngày tái khám + tên bác sĩ/bệnh nhân).
 */
export async function notifyFollowUpScheduled(params: {
  patientId: number;
  doctorId?: number | null;
  doctorName?: string | null;
  patientName?: string | null;
  followUpDate?: string | null;
  followUpTime?: string | null;
  followUpReason?: string | null;
  patientLink?: string;
  doctorLink?: string;
  notifyPatient?: boolean;
  notifyDoctor?: boolean;
  db?: typeof prisma;
}): Promise<{ notifiedPatient: boolean; notifiedDoctor: boolean }> {
  const dateInfo = formatFollowUpDateDisplay(params.followUpDate);
  if (!dateInfo) {
    return { notifiedPatient: false, notifiedDoctor: false };
  }

  const db = params.db ?? prisma;
  if (!db?.notification?.create) {
    return { notifiedPatient: false, notifiedDoctor: false };
  }

  const doctorLabel = cleanDoctorDisplayName(params.doctorName);
  const patientLabel = cleanPatientDisplayName(params.patientName);
  const timeTrimmed = typeof params.followUpTime === 'string' ? params.followUpTime.trim() : '';
  const reasonTrimmed = typeof params.followUpReason === 'string' ? params.followUpReason.trim() : '';

  const timePart = timeTrimmed ? ` lúc ${timeTrimmed}` : '';
  const reasonPart = reasonTrimmed ? ` Lý do: ${reasonTrimmed}.` : '';

  let notifiedPatient = false;
  let notifiedDoctor = false;

  // 1. Thông báo cho bệnh nhân
  if (
    params.notifyPatient !== false &&
    Number.isSafeInteger(params.patientId) &&
    params.patientId > 0
  ) {
    const existingPatientNotif = db.notification.findFirst
      ? await db.notification.findFirst({
          where: {
            userId: params.patientId,
            type: 'FOLLOW_UP',
            AND: [
              { message: { contains: dateInfo.display } },
              { message: { contains: doctorLabel } },
            ],
          },
          select: { id: true },
        })
      : null;

    if (!existingPatientNotif) {
      await db.notification.create({
        data: {
          userId: params.patientId,
          title: 'Lịch hẹn tái khám từ bác sĩ',
          message: `BS. ${doctorLabel} đã đặt lịch tái khám cho bạn vào ngày ${dateInfo.display}${timePart}.${reasonPart} Nhấn để xem chi tiết.`,
          type: 'FOLLOW_UP',
          link: params.patientLink || '/patient/medical-record',
        },
      });
      notifiedPatient = true;
    }
  }

  // 2. Thông báo xác nhận cho bác sĩ
  if (
    params.notifyDoctor !== false &&
    typeof params.doctorId === 'number' &&
    Number.isSafeInteger(params.doctorId) &&
    params.doctorId > 0
  ) {
    const existingDoctorNotif = db.notification.findFirst
      ? await db.notification.findFirst({
          where: {
            userId: params.doctorId,
            type: 'FOLLOW_UP',
            AND: [
              { message: { contains: dateInfo.display } },
              { message: { contains: patientLabel } },
            ],
          },
          select: { id: true },
        })
      : null;

    if (!existingDoctorNotif) {
      await db.notification.create({
        data: {
          userId: params.doctorId,
          title: 'Đã đặt lịch tái khám cho bệnh nhân',
          message: `Bạn đã đặt lịch tái khám cho bệnh nhân ${patientLabel} vào ngày ${dateInfo.display}${timePart}.${reasonPart}`,
          type: 'FOLLOW_UP',
          link: params.doctorLink || '/doctor/records',
        },
      });
      notifiedDoctor = true;
    }
  }

  return { notifiedPatient, notifiedDoctor };
}

/**
 * Tự động đồng bộ các lịch tái khám sắp tới (từ hôm nay trở đi) đã lưu trong
 * Examination / Prescription phát hành nhưng chưa có thông báo FOLLOW_UP.
 */
export async function syncUpcomingFollowUpNotifications(params: {
  patientIds?: number[];
  doctorId?: number;
  db?: typeof prisma;
  now?: Date;
}): Promise<{ createdCount: number }> {
  const db = params.db ?? prisma;
  if (!db?.examination?.findMany || !db?.prescription?.findMany || !db?.notification?.create) {
    return { createdCount: 0 };
  }

  const validPatientIds = (params.patientIds || []).filter(
    (id) => Number.isSafeInteger(id) && id > 0
  );
  const validDoctorId =
    typeof params.doctorId === 'number' && Number.isSafeInteger(params.doctorId) && params.doctorId > 0
      ? params.doctorId
      : null;

  if (validPatientIds.length === 0 && !validDoctorId) {
    return { createdCount: 0 };
  }

  const todayIso = vietnamDateTime(params.now ?? new Date()).date;
  const scopeWhere =
    validDoctorId !== null
      ? { doctorId: validDoctorId }
      : { patientId: { in: validPatientIds } };

  const [examinations, prescriptions] = await Promise.all([
    db.examination.findMany({
      where: {
        ...scopeWhere,
        followUpDate: { not: null },
      },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        followUpDate: true,
        followUpTime: true,
        followUpReason: true,
        doctor: { select: { fullName: true } },
        patient: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    db.prescription.findMany({
      where: {
        ...scopeWhere,
        followUpDate: { not: null },
        status: { notIn: ['Nháp', 'Đã hủy'] },
      },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        followUpDate: true,
        doctor: { select: { fullName: true } },
        patient: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);

  let createdCount = 0;
  const isDoctorSync = validDoctorId !== null;

  for (const exam of examinations) {
    const parsed = formatFollowUpDateDisplay(exam.followUpDate);
    if (!parsed?.iso || parsed.iso < todayIso) continue;
    const res = await notifyFollowUpScheduled({
      patientId: exam.patientId,
      doctorId: exam.doctorId,
      doctorName: exam.doctor?.fullName,
      patientName: exam.patient?.fullName,
      followUpDate: exam.followUpDate,
      followUpTime: exam.followUpTime,
      followUpReason: exam.followUpReason,
      patientLink: `/patient/medical-record/${exam.id}`,
      doctorLink: `/doctor/records/detail?id=${exam.id}`,
      notifyPatient: !isDoctorSync,
      notifyDoctor: isDoctorSync,
      db,
    });
    if (res.notifiedPatient) createdCount++;
    if (res.notifiedDoctor) createdCount++;
  }

  for (const rx of prescriptions) {
    const parsed = formatFollowUpDateDisplay(rx.followUpDate);
    if (!parsed?.iso || parsed.iso < todayIso) continue;
    const res = await notifyFollowUpScheduled({
      patientId: rx.patientId,
      doctorId: rx.doctorId,
      doctorName: rx.doctor?.fullName,
      patientName: rx.patient?.fullName,
      followUpDate: rx.followUpDate,
      patientLink: `/patient/prescriptions/${rx.id}`,
      doctorLink: `/doctor/prescriptions/${rx.id}`,
      notifyPatient: !isDoctorSync,
      notifyDoctor: isDoctorSync,
      db,
    });
    if (res.notifiedPatient) createdCount++;
    if (res.notifiedDoctor) createdCount++;
  }

  return { createdCount };
}
