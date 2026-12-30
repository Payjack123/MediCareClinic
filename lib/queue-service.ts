import prisma from '@/lib/prisma';
import { Prisma } from '@/lib/generated/prisma';
import { bookingDateAliases } from '@/lib/booking-utils';
import {
  buildExamStartedNotificationMessage,
  CALLABLE_QUEUE_STATUSES,
  EXAM_STARTED_NOTIFICATION_TITLE,
  EXAMINING_STATUS,
  EXAMINING_STATUSES,
  extractDisplayPatientName,
  findBlockingExamination,
  formatBlockingExaminationMessage,
  formatDoctorLabel,
  isExaminingStatus,
  matchesRoomFilter,
  normalizeRoomKey,
  selectNextCallableAppointment,
  type ActiveExaminationInfo,
} from '@/lib/queue-rules';

export interface QueueCallFilters {
  specialty?: string;
  room?: string;
  doctor?: string;
}

export interface QueueCallResult {
  success: boolean;
  code?:
    | 'NOT_FOUND'
    | 'INVALID_STATUS'
    | 'ROOM_OR_DOCTOR_BUSY'
    | 'NO_WAITING'
    | 'ERROR';
  message?: string;
  id?: number;
  queueNumber?: string | null;
  patientName?: string;
  doctorName?: string;
  room?: string | null;
  examStartedAt?: string;
  blocking?: ActiveExaminationInfo | null;
}

type QueueDbClient = typeof prisma;
type QueueTxClient = Prisma.TransactionClient;

const activeAppointmentSelect = {
  id: true,
  patientId: true,
  doctorId: true,
  appointmentCode: true,
  room: true,
  bookingDate: true,
  queueNumber: true,
  status: true,
  specialty: true,
  reason: true,
  patient: { select: { fullName: true } },
  doctor: { select: { fullName: true } },
} as const;

function buildBookingDateFilter(dateStr: string) {
  const aliases = bookingDateAliases(dateStr);
  return aliases.length > 0 ? { in: aliases } : dateStr;
}

function toActiveExamInfo(apt: {
  id: number;
  patientId?: number | null;
  doctorId: number;
  room: string | null;
  queueNumber: string | null;
  reason: string | null;
  patient?: { fullName?: string | null } | null;
  doctor?: { fullName?: string | null } | null;
}): ActiveExaminationInfo {
  return {
    id: apt.id,
    patientId: apt.patientId ?? null,
    doctorId: apt.doctorId,
    room: apt.room,
    queueNumber: apt.queueNumber,
    doctorName: apt.doctor?.fullName ? formatDoctorLabel(apt.doctor.fullName) : null,
    patientName: extractDisplayPatientName(apt.patient?.fullName, apt.reason),
  };
}

function isRetryableLockError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; meta?: { code?: string | number } };
  if (err.code === 'P2034') return true;
  if (err.code === 'P2010' && ['1213', '1205'].includes(String(err.meta?.code))) return true;
  return false;
}

async function lockDoctorRows(tx: QueueTxClient, doctorIds: number[]) {
  const lockIds = [...new Set(doctorIds.filter((id) => Number.isSafeInteger(id) && id > 0))].sort(
    (a, b) => a - b
  );
  if (lockIds.length === 0) return;
  await tx.$queryRaw`SELECT id FROM users WHERE id IN (${Prisma.join(lockIds)}) ORDER BY id FOR UPDATE`;
}

async function recordExamStartedEvent(
  tx: QueueTxClient,
  params: {
    doctorId: number;
    appointmentId: number;
    appointmentCode?: string | null;
    patientName: string;
    queueNumber?: string | null;
    room?: string | null;
    startedAt: Date;
  }
) {
  if (!tx.notification?.create) return;
  await tx.notification.create({
    data: {
      userId: params.doctorId,
      title: EXAM_STARTED_NOTIFICATION_TITLE,
      message: buildExamStartedNotificationMessage({
        patientName: params.patientName,
        queueNumber: params.queueNumber,
        appointmentCode: params.appointmentCode,
        appointmentId: params.appointmentId,
        room: params.room,
      }),
      type: 'APPOINTMENT',
      link: '/doctor/today-appointments',
      createdAt: params.startedAt,
    },
  });
}

function getInvalidStatusMessage(status: string): string {
  if (isExaminingStatus(status)) {
    return 'Bệnh nhân này hiện đang trong lượt khám.';
  }
  if (status === 'HOÀN THÀNH' || status === 'Đã khám') {
    return 'Lượt khám của bệnh nhân này đã hoàn thành.';
  }
  if (status === 'ĐÃ HỦY' || status === 'Đã hủy') {
    return 'Lịch hẹn này đã bị hủy, không thể gọi vào khám.';
  }
  return 'Bệnh nhân chưa được cấp số thứ tự hợp lệ để gọi vào khám.';
}

/**
 * Kiểm tra và chuyển 1 lịch hẹn sang trạng thái ĐANG KHÁM một cách an toàn (chống gọi trùng đồng thời).
 * Quy tắc: mỗi bác sĩ và mỗi phòng khám chỉ được có tối đa 1 bệnh nhân ở trạng thái ĐANG KHÁM tại một thời điểm.
 */
export async function callAppointmentToExamination(
  appointmentId: number,
  options?: {
    allowedStatuses?: readonly string[];
    db?: QueueDbClient;
  }
): Promise<QueueCallResult> {
  const db = options?.db ?? prisma;
  const allowedStatuses = options?.allowedStatuses ?? CALLABLE_QUEUE_STATUSES;

  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(
        async (tx) => {
          const initialTarget = await tx.appointment.findUnique({
            where: { id: appointmentId },
            select: { id: true, patientId: true, doctorId: true, room: true, bookingDate: true },
          });

          if (!initialTarget) {
            return {
              success: false,
              code: 'NOT_FOUND',
              message: 'Không tìm thấy lịch hẹn cần gọi.',
            };
          }

          const dateFilter = buildBookingDateFilter(initialTarget.bookingDate);
          const targetRoomKey = normalizeRoomKey(initialTarget.room);

          // Tìm toàn bộ doctorId liên quan (cùng bác sĩ, cùng phòng hoặc cùng bệnh nhân đang khám trong ngày) để khóa hàng theo thứ tự tăng dần
          const relatedAppointments = await tx.appointment.findMany({
            where: {
              bookingDate: dateFilter,
              status: { in: [...EXAMINING_STATUSES, ...CALLABLE_QUEUE_STATUSES] },
            },
            select: { patientId: true, doctorId: true, room: true },
          });

          const doctorIdsToLock = [initialTarget.doctorId];
          for (const apt of relatedAppointments) {
            if (
              apt.doctorId === initialTarget.doctorId ||
              (initialTarget.patientId && apt.patientId === initialTarget.patientId) ||
              (targetRoomKey && normalizeRoomKey(apt.room) === targetRoomKey)
            ) {
              doctorIdsToLock.push(apt.doctorId);
            }
          }

          await lockDoctorRows(tx, doctorIdsToLock);

          // Đọc lại bản ghi sau khi đã giữ khóa để đảm bảo trạng thái mới nhất
          const target = await tx.appointment.findUnique({
            where: { id: appointmentId },
            select: activeAppointmentSelect,
          });

          if (!target) {
            return {
              success: false,
              code: 'NOT_FOUND',
              message: 'Không tìm thấy lịch hẹn cần gọi.',
            };
          }

          if (!allowedStatuses.includes(target.status)) {
            return {
              success: false,
              code: 'INVALID_STATUS',
              message: getInvalidStatusMessage(target.status),
            };
          }

          const activeAppointments = await tx.appointment.findMany({
            where: {
              bookingDate: buildBookingDateFilter(target.bookingDate),
              status: { in: [...EXAMINING_STATUSES] },
              id: { not: target.id },
            },
            select: activeAppointmentSelect,
          });

          const activeExams = activeAppointments.map(toActiveExamInfo);
          const targetRef = {
            id: target.id,
            patientId: target.patientId ?? null,
            doctorId: target.doctorId,
            room: target.room,
            doctorName: target.doctor?.fullName ? formatDoctorLabel(target.doctor.fullName) : null,
            queueNumber: target.queueNumber,
            patientName: extractDisplayPatientName(target.patient?.fullName, target.reason),
          };

          const blocking = findBlockingExamination(targetRef, activeExams);
          if (blocking) {
            return {
              success: false,
              code: 'ROOM_OR_DOCTOR_BUSY',
              message: formatBlockingExaminationMessage(targetRef, blocking),
              blocking,
            };
          }

          const startedAt = new Date();
          await tx.appointment.update({
            where: { id: target.id },
            data: { status: EXAMINING_STATUS },
          });

          await recordExamStartedEvent(tx, {
            doctorId: target.doctorId,
            appointmentId: target.id,
            appointmentCode: target.appointmentCode,
            patientName: targetRef.patientName,
            queueNumber: target.queueNumber,
            room: target.room,
            startedAt,
          });

          return {
            success: true,
            id: target.id,
            queueNumber: target.queueNumber,
            patientName: targetRef.patientName,
            doctorName: targetRef.doctorName ?? undefined,
            room: target.room,
            examStartedAt: startedAt.toISOString(),
          };
        },
        { maxWait: 10000, timeout: 15000 }
      );
    } catch (error) {
      if (attempt < 2 && isRetryableLockError(error)) {
        continue;
      }
      throw error;
    }
  }
}

/**
 * Gọi bệnh nhân đang chờ tiếp theo trong ngày có bác sĩ và phòng khám đều đang trống.
 * Hỗ trợ lọc theo chuyên khoa, phòng khám, bác sĩ đang chọn trên màn hình hàng đợi.
 */
export async function callNextAvailableAppointment(
  dateStr: string,
  filters?: QueueCallFilters,
  db: QueueDbClient = prisma
): Promise<QueueCallResult> {
  const dateFilter = buildBookingDateFilter(dateStr);

  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(
        async (tx) => {
          // Khóa toàn bộ bác sĩ có lượt chờ hoặc đang khám trong ngày để chống race condition giữa nhiều tab/lễ tân
          const dayQueueRefs = await tx.appointment.findMany({
            where: {
              bookingDate: dateFilter,
              status: { in: ['ĐÃ CẤP SỐ', ...EXAMINING_STATUSES] },
            },
            select: { doctorId: true },
          });

          if (dayQueueRefs.length === 0) {
            return {
              success: false,
              code: 'NO_WAITING',
              message: 'Không có bệnh nhân nào đang chờ.',
            };
          }

          await lockDoctorRows(
            tx,
            dayQueueRefs.map((item) => item.doctorId)
          );

          const [waitingAppointments, activeAppointments] = await Promise.all([
            tx.appointment.findMany({
              where: {
                bookingDate: dateFilter,
                status: 'ĐÃ CẤP SỐ',
              },
              select: activeAppointmentSelect,
            }),
            tx.appointment.findMany({
              where: {
                bookingDate: dateFilter,
                status: { in: [...EXAMINING_STATUSES] },
              },
              select: activeAppointmentSelect,
            }),
          ]);

          const filteredWaiting = waitingAppointments.filter((apt) => {
            if (filters?.specialty && filters.specialty !== 'all' && apt.specialty !== filters.specialty) {
              return false;
            }
            if (filters?.room && filters.room !== 'all' && !matchesRoomFilter(apt.room || 'Phòng 201', filters.room)) {
              return false;
            }
            if (
              filters?.doctor &&
              filters.doctor !== 'all' &&
              formatDoctorLabel(apt.doctor?.fullName) !== filters.doctor
            ) {
              return false;
            }
            return true;
          });

          if (filteredWaiting.length === 0) {
            return {
              success: false,
              code: 'NO_WAITING',
              message: 'Không có bệnh nhân nào đang chờ phù hợp bộ lọc hiện tại.',
            };
          }

          const activeExams = activeAppointments.map(toActiveExamInfo);
          const waitingRefs = filteredWaiting.map((apt) => ({
            id: apt.id,
            patientId: apt.patientId ?? null,
            doctorId: apt.doctorId,
            appointmentCode: apt.appointmentCode,
            room: apt.room,
            doctorName: apt.doctor?.fullName ? formatDoctorLabel(apt.doctor.fullName) : null,
            queueNumber: apt.queueNumber,
            patientName: extractDisplayPatientName(apt.patient?.fullName, apt.reason),
          }));

          const { candidate, firstWaiting, firstBlocking } = selectNextCallableAppointment(
            waitingRefs,
            activeExams
          );

          if (!candidate) {
            const message =
              firstWaiting && firstBlocking
                ? formatBlockingExaminationMessage(firstWaiting, firstBlocking)
                : 'Tất cả phòng khám/bác sĩ có bệnh nhân chờ hiện đều đang khám. Vui lòng kết thúc lượt khám hiện tại trước khi gọi tiếp.';

            return {
              success: false,
              code: 'ROOM_OR_DOCTOR_BUSY',
              message,
              blocking: firstBlocking,
            };
          }

          const startedAt = new Date();
          await tx.appointment.update({
            where: { id: candidate.id },
            data: { status: EXAMINING_STATUS },
          });

          await recordExamStartedEvent(tx, {
            doctorId: candidate.doctorId,
            appointmentId: candidate.id,
            appointmentCode: candidate.appointmentCode,
            patientName: candidate.patientName,
            queueNumber: candidate.queueNumber,
            room: candidate.room,
            startedAt,
          });

          return {
            success: true,
            id: candidate.id,
            queueNumber: candidate.queueNumber,
            patientName: candidate.patientName,
            doctorName: candidate.doctorName ?? undefined,
            room: candidate.room,
            examStartedAt: startedAt.toISOString(),
          };
        },
        { maxWait: 10000, timeout: 15000 }
      );
    } catch (error) {
      if (attempt < 2 && isRetryableLockError(error)) {
        continue;
      }
      throw error;
    }
  }
}
