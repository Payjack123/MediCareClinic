import prisma from '@/lib/prisma';
import {
  buildOverdueDoctorNotificationMessage,
  buildOverduePatientNotificationMessage,
  buildOverdueReceptionistNotificationMessage,
  evaluateAppointmentOverdue,
  OVERDUE_APPOINTMENT_STATUS,
  OVERDUE_CANDIDATE_STATUSES,
  OVERDUE_DOCTOR_NOTIFICATION_TITLE,
  OVERDUE_PATIENT_NOTIFICATION_TITLE,
  OVERDUE_RECEPTIONIST_NOTIFICATION_TITLE,
} from '@/lib/appointment-due';
import { extractDisplayPatientName, matchesAppointmentMarker } from '@/lib/queue-rules';

const STRAY_UNPAID_INVOICE_STATUSES = [
  'Chờ thanh toán',
  'Chưa thanh toán',
  'CHƯA THANH TOÁN',
  'Quá hạn',
] as const;

export interface SyncOverdueAppointmentsOptions {
  patientIds?: number[];
  doctorId?: number;
  appointmentId?: number;
  now?: Date;
  db?: typeof prisma;
}

export interface SyncOverdueAppointmentsResult {
  markedOverdueIds: number[];
  notifiedPatientIds: number[];
  newlyMarkedCount: number;
}

/**
 * Quét các lịch hẹn chưa hoàn tất đã quá thời gian khám, tự động:
 * 1. Cập nhật trạng thái sang 'QUÁ HẠN' (có điều kiện chống ghi đè trùng khi nhiều request song song).
 * 2. Tăng noShowCount của bệnh nhân nếu lịch quá hạn do chưa check-in.
 * 3. Hủy mềm hóa đơn chưa thanh toán cũ (nếu có) gắn với lịch quá hạn.
 * 4. Gửi thông báo (không trùng lặp) đến Bệnh nhân (và người giám hộ), Bác sĩ phụ trách và Lễ tân.
 */
export async function syncOverdueAppointmentsAndNotify(
  options?: SyncOverdueAppointmentsOptions
): Promise<SyncOverdueAppointmentsResult> {
  const db = options?.db ?? prisma;
  const now = options?.now ?? new Date();

  const patientIdsFilter = options?.patientIds?.filter(
    (id) => Number.isSafeInteger(id) && id > 0
  );

  if (options?.patientIds && (!patientIdsFilter || patientIdsFilter.length === 0)) {
    return { markedOverdueIds: [], notifiedPatientIds: [], newlyMarkedCount: 0 };
  }

  const candidates = await db.appointment.findMany({
    where: {
      ...(patientIdsFilter ? { patientId: { in: patientIdsFilter } } : {}),
      ...(options?.doctorId ? { doctorId: options.doctorId } : {}),
      ...(options?.appointmentId ? { id: options.appointmentId } : {}),
      status: { in: [...OVERDUE_CANDIDATE_STATUSES] },
    },
    include: {
      patient: {
        select: {
          id: true,
          fullName: true,
          patientProfile: { select: { id: true } },
          memberOfFamilies: { select: { userId: true } },
        },
      },
      doctor: {
        select: { id: true, fullName: true },
      },
    },
  });

  const overdueEntries = candidates
    .map((apt) => ({
      apt,
      evalResult: evaluateAppointmentOverdue(apt.bookingDate, apt.bookingTime, apt.status, now),
    }))
    .filter((entry) => entry.evalResult.shouldTransition);

  if (overdueEntries.length === 0) {
    return { markedOverdueIds: [], notifiedPatientIds: [], newlyMarkedCount: 0 };
  }

  const receptionists = await db.user.findMany({
    where: { role: 'RECEPTIONIST', status: 'Hoạt động' },
    select: { id: true },
  });
  const receptionistIds = receptionists.map((r) => r.id);

  const recipientUserIds = new Set<number>(receptionistIds);
  for (const { apt } of overdueEntries) {
    recipientUserIds.add(apt.patientId);
    if (apt.doctorId) recipientUserIds.add(apt.doctorId);
    for (const member of apt.patient?.memberOfFamilies || []) {
      recipientUserIds.add(member.userId);
    }
  }

  const existingNotifs =
    recipientUserIds.size > 0
      ? await db.notification.findMany({
          where: {
            userId: { in: Array.from(recipientUserIds) },
            title: {
              in: [
                OVERDUE_PATIENT_NOTIFICATION_TITLE,
                OVERDUE_DOCTOR_NOTIFICATION_TITLE,
                OVERDUE_RECEPTIONIST_NOTIFICATION_TITLE,
              ],
            },
          },
          select: { userId: true, title: true, message: true },
        })
      : [];

  const hasNotification = (
    userId: number,
    title: string,
    appointmentCode: string | null | undefined,
    appointmentId: number
  ) =>
    existingNotifs.some(
      (n) =>
        n.userId === userId &&
        n.title === title &&
        matchesAppointmentMarker(n.message, appointmentCode, appointmentId)
    );

  const markedOverdueIds: number[] = [];
  const notifiedPatientIds = new Set<number>();
  const notificationsToCreate: Array<{
    userId: number;
    title: string;
    message: string;
    type: string;
    link: string;
  }> = [];

  for (const { apt, evalResult } of overdueEntries) {
    // Chuyển trạng thái có điều kiện để tránh xử lý trùng khi nhiều tab tải cùng lúc
    const updated = await db.appointment.updateMany({
      where: {
        id: apt.id,
        status: { in: [...OVERDUE_CANDIDATE_STATUSES] },
      },
      data: {
        status: OVERDUE_APPOINTMENT_STATUS,
      },
    });

    if (updated.count === 0) continue;

    markedOverdueIds.push(apt.id);

    // Tăng bộ đếm không đến khám nếu bệnh nhân chưa check-in
    if (evalResult.shouldIncrementNoShow && apt.patient?.patientProfile) {
      await db.patientProfile.updateMany({
        where: { userId: apt.patientId },
        data: { noShowCount: { increment: 1 } },
      });
    }

    // Hủy mềm hóa đơn chưa thanh toán cũ (nếu có) gắn với lịch quá hạn
    await db.invoice.updateMany({
      where: {
        appointmentId: apt.id,
        status: { in: [...STRAY_UNPAID_INVOICE_STATUSES] },
      },
      data: { status: 'Đã hủy' },
    });

    const displayDate = evalResult.displayDate;
    const displayPatientName = extractDisplayPatientName(apt.patient?.fullName, apt.reason);

    // 1. Thông báo cho bệnh nhân & người đặt hộ (nếu có)
    const patientMsg = buildOverduePatientNotificationMessage({
      appointmentCode: apt.appointmentCode,
      appointmentId: apt.id,
      specialty: apt.specialty,
      doctorName: apt.doctor?.fullName,
      bookingDate: displayDate,
      bookingTime: apt.bookingTime,
      wasCheckedIn: evalResult.wasCheckedIn,
    });

    const patientRecipients = new Set<number>([apt.patientId]);
    for (const member of apt.patient?.memberOfFamilies || []) {
      patientRecipients.add(member.userId);
    }

    for (const targetUserId of patientRecipients) {
      if (
        !hasNotification(
          targetUserId,
          OVERDUE_PATIENT_NOTIFICATION_TITLE,
          apt.appointmentCode,
          apt.id
        )
      ) {
        notificationsToCreate.push({
          userId: targetUserId,
          title: OVERDUE_PATIENT_NOTIFICATION_TITLE,
          message: patientMsg,
          type: 'WARNING',
          link: '/patient/my-appointments',
        });
        notifiedPatientIds.add(targetUserId);
      }
    }

    // 2. Thông báo cho bác sĩ phụ trách
    if (
      apt.doctorId &&
      !hasNotification(
        apt.doctorId,
        OVERDUE_DOCTOR_NOTIFICATION_TITLE,
        apt.appointmentCode,
        apt.id
      )
    ) {
      notificationsToCreate.push({
        userId: apt.doctorId,
        title: OVERDUE_DOCTOR_NOTIFICATION_TITLE,
        message: buildOverdueDoctorNotificationMessage({
          appointmentCode: apt.appointmentCode,
          appointmentId: apt.id,
          patientName: displayPatientName,
          bookingDate: displayDate,
          bookingTime: apt.bookingTime,
          wasCheckedIn: evalResult.wasCheckedIn,
        }),
        type: 'WARNING',
        link: '/doctor/my-appointments',
      });
    }

    // 3. Thông báo cho toàn bộ Lễ tân đang hoạt động
    const recMsg = buildOverdueReceptionistNotificationMessage({
      appointmentCode: apt.appointmentCode,
      appointmentId: apt.id,
      patientName: displayPatientName,
      doctorName: apt.doctor?.fullName,
      bookingDate: displayDate,
      bookingTime: apt.bookingTime,
      wasCheckedIn: evalResult.wasCheckedIn,
    });
    for (const recId of receptionistIds) {
      if (
        !hasNotification(
          recId,
          OVERDUE_RECEPTIONIST_NOTIFICATION_TITLE,
          apt.appointmentCode,
          apt.id
        )
      ) {
        notificationsToCreate.push({
          userId: recId,
          title: OVERDUE_RECEPTIONIST_NOTIFICATION_TITLE,
          message: recMsg,
          type: 'WARNING',
          link: '/receptionist/appointments',
        });
      }
    }
  }

  if (notificationsToCreate.length > 0) {
    await db.notification.createMany({
      data: notificationsToCreate,
    });
  }

  return {
    markedOverdueIds,
    notifiedPatientIds: Array.from(notifiedPatientIds),
    newlyMarkedCount: markedOverdueIds.length,
  };
}
