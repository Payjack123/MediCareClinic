import prisma from '@/lib/prisma';
import { normalizeBookingDate, vietnamDateTime } from '@/lib/booking-utils';
import { isOverdueAppointmentStatus } from '@/lib/appointment-due';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';
import { formatDoctorLabel, isExaminingStatus } from '@/lib/queue-rules';

// Các trạng thái cho phép bác sĩ thực hiện nghiệp vụ khám lâm sàng cho đúng lịch hẹn của mình
export const ACTIVE_CLINICAL_APPOINTMENT_STATUSES = [
  'ĐANG KHÁM',
  'Đang khám',
  'ĐÃ CẤP SỐ',
  'ĐÃ XÁC NHẬN',
] as const;

export const COMPLETED_APPOINTMENT_STATUSES = ['HOÀN THÀNH', 'Đã khám'] as const;

export const CLOSED_INVOICE_STATUSES = [
  'Đã thanh toán',
  'ĐÃ THANH TOÁN',
  'Đã hủy',
  'Hủy',
] as const;

export type ClinicalActionType =
  | 'medical_record'
  | 'lab_order'
  | 'lab_evaluate'
  | 'prescription'
  | 'complete_exam';

export interface ClinicalAppointmentCandidate {
  id: number;
  patientId: number;
  doctorId: number;
  appointmentCode?: string | null;
  bookingDate: string;
  bookingTime: string;
  specialty?: string | null;
  room?: string | null;
  reason?: string | null;
  status: string;
  createdAt: Date;
  doctor?: { id?: number; fullName?: string | null } | null;
  examination?: { id: number } | null;
  invoice?: { id: number; status: string } | null;
}

export interface ClinicalAccessResult {
  allowed: boolean;
  code?:
    | 'INVALID_ACTOR'
    | 'PATIENT_IN_EXAM_WITH_OTHER_DOCTOR'
    | 'APPOINTMENT_NOT_FOUND'
    | 'APPOINTMENT_WRONG_OWNER'
    | 'APPOINTMENT_OVERDUE'
    | 'APPOINTMENT_NOT_CHECKED_IN'
    | 'APPOINTMENT_CANCELLED'
    | 'APPOINTMENT_ALREADY_COMPLETED'
    | 'APPOINTMENT_ALREADY_HAS_RECORD'
    | 'APPOINTMENT_FUTURE_DATE'
    | 'NO_ACTIVE_APPOINTMENT';
  message?: string;
  appointment: ClinicalAppointmentCandidate | null;
  blockingAppointment?: ClinicalAppointmentCandidate | null;
}

export function normalizeDoctorNameKey(name: string | null | undefined): string {
  return (name || '')
    .replace(/^BS\.?\s*/i, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function parseLabNotesJson(notes: string | null | undefined): Record<string, any> | null {
  if (!notes) return null;
  try {
    const parsed = JSON.parse(notes);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function isActiveClinicalStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return (ACTIVE_CLINICAL_APPOINTMENT_STATUSES as readonly string[]).includes(status.trim());
}

export function isCompletedAppointmentStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return (COMPLETED_APPOINTMENT_STATUSES as readonly string[]).includes(status.trim());
}

function isCancelledStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return ['ĐÃ HỦY', 'Đã hủy', 'BỎ LƯỢT', 'Không đến', 'KHÔNG ĐẾN'].includes(status.trim());
}

function isUncheckedStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return ['CHỜ XÁC NHẬN', 'Chờ xác nhận', 'Đã đặt'].includes(status.trim());
}

function isClosedInvoice(invoice: { status?: string | null } | null | undefined): boolean {
  if (!invoice?.status) return false;
  return (CLOSED_INVOICE_STATUSES as readonly string[]).includes(invoice.status.trim());
}

function sortClinicalCandidates(
  appointments: ClinicalAppointmentCandidate[]
): ClinicalAppointmentCandidate[] {
  const rank = (status: string) => {
    if (isExaminingStatus(status)) return 0;
    if (status === 'ĐÃ CẤP SỐ') return 1;
    if (status === 'ĐÃ XÁC NHẬN') return 2;
    return 3;
  };
  return [...appointments].sort((a, b) => {
    const rDiff = rank(a.status) - rank(b.status);
    if (rDiff !== 0) return rDiff;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });
}

function buildBlockedStatusMessage(
  status: string,
  action: ClinicalActionType
): { code: ClinicalAccessResult['code']; message: string } {
  const actionLabel =
    action === 'medical_record'
      ? 'tạo hồ sơ bệnh án'
      : action === 'lab_order'
      ? 'chỉ định xét nghiệm'
      : action === 'lab_evaluate'
      ? 'đánh giá kết quả xét nghiệm'
      : action === 'prescription'
      ? 'kê hoặc phát hành đơn thuốc'
      : 'kết thúc lượt khám';

  if (isOverdueAppointmentStatus(status)) {
    return {
      code: 'APPOINTMENT_OVERDUE',
      message: `Lịch hẹn của bệnh nhân với bạn đã quá hạn. Không thể ${actionLabel} cho lịch hẹn đã quá hạn.`,
    };
  }
  if (isUncheckedStatus(status)) {
    return {
      code: 'APPOINTMENT_NOT_CHECKED_IN',
      message: `Bệnh nhân chưa được lễ tân xác nhận check-in cho lịch hẹn với bạn. Không thể ${actionLabel} khi bệnh nhân chưa đến khám.`,
    };
  }
  if (isCancelledStatus(status)) {
    return {
      code: 'APPOINTMENT_CANCELLED',
      message: `Lịch hẹn của bệnh nhân với bạn đã bị hủy hoặc bỏ lượt. Không thể ${actionLabel}.`,
    };
  }
  if (isCompletedAppointmentStatus(status)) {
    return {
      code: 'APPOINTMENT_ALREADY_COMPLETED',
      message: `Lượt khám trước của bệnh nhân với bạn đã hoàn tất. Bệnh nhân cần có lịch hẹn mới đã check-in để ${actionLabel}.`,
    };
  }
  return {
    code: 'NO_ACTIVE_APPOINTMENT',
    message: `Bệnh nhân hiện không có lượt khám hợp lệ (đã check-in / đang khám) với bạn để ${actionLabel}.`,
  };
}

/**
 * Kiểm tra bác sĩ có quyền thực hiện nghiệp vụ khám lâm sàng cho bệnh nhân hay không:
 * 1. Đồng bộ lịch quá hạn trước khi kiểm tra để không lọt lịch đã hết giờ chưa check-in.
 * 2. Chặn tuyệt đối nếu bệnh nhân hiện đang ở trạng thái ĐANG KHÁM với một bác sĩ khác.
 * 3. Yêu cầu bác sĩ hiện tại phải có lịch hẹn hợp lệ (ĐANG KHÁM / ĐÃ CẤP SỐ / ĐÃ XÁC NHẬN) của chính mình
 *    với bệnh nhân đó trong ngày hiện tại (không dùng lịch QUÁ HẠN, CHỜ XÁC NHẬN, ĐÃ HỦY hay lịch của bác sĩ khác).
 * 4. Riêng các bước tiếp nối sau khi vừa lưu bệnh án trong cùng buổi khám (chỉ định XN, đánh giá KQ XN, kê đơn thuốc),
 *    cho phép dùng lịch HOÀN THÀNH của CHÍNH bác sĩ đó trong ĐÚNG NGÀY HÔM NAY khi hóa đơn chưa thanh toán/hủy.
 */
export async function validateDoctorClinicalAccess(params: {
  patientId: number;
  doctorId: number;
  action: ClinicalActionType;
  appointmentId?: number | null;
  allowTodayUnpaidCompleted?: boolean;
  syncOverdue?: boolean;
  db?: typeof prisma;
  now?: Date;
}): Promise<ClinicalAccessResult> {
  const { patientId, doctorId, action, appointmentId } = params;
  const db = params.db ?? prisma;
  const now = params.now ?? new Date();
  const allowTodayUnpaidCompleted =
    params.allowTodayUnpaidCompleted ??
    (action === 'lab_order' || action === 'lab_evaluate' || action === 'prescription');

  if (!Number.isSafeInteger(patientId) || patientId <= 0 || !Number.isSafeInteger(doctorId) || doctorId <= 0) {
    return {
      allowed: false,
      code: 'INVALID_ACTOR',
      message: 'Thông tin bác sĩ hoặc bệnh nhân không hợp lệ.',
      appointment: null,
    };
  }

  // 1. Đồng bộ trạng thái quá hạn trước khi kiểm tra
  if (params.syncOverdue !== false) {
    try {
      await syncOverdueAppointmentsAndNotify({
        patientIds: [patientId],
        doctorId,
        db,
        now,
      });
    } catch (err) {
      console.error('Lỗi đồng bộ lịch quá hạn trong clinical guard:', err);
    }
  }

  const todayIso = vietnamDateTime(now).date;

  // 2. Lấy toàn bộ lịch hẹn của bệnh nhân để vừa kiểm tra xung đột bác sĩ khác vừa chọn đúng lịch của bác sĩ hiện tại
  const patientAppointments: ClinicalAppointmentCandidate[] = await db.appointment.findMany({
    where: { patientId },
    include: {
      doctor: { select: { id: true, fullName: true } },
      examination: { select: { id: true } },
      invoice: { select: { id: true, status: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  // Kiểm tra xung đột: bệnh nhân đang được bác sĩ KHÁC khám -> chặn mọi thao tác khám/kê đơn/tạo bệnh án/kết thúc khám
  const otherDoctorExamining = patientAppointments.find(
    (apt) => apt.doctorId !== doctorId && isExaminingStatus(apt.status)
  );
  if (otherDoctorExamining) {
    const otherDoctorLabel = formatDoctorLabel(otherDoctorExamining.doctor?.fullName);
    const codeSuffix = otherDoctorExamining.appointmentCode
      ? ` (mã lịch ${otherDoctorExamining.appointmentCode})`
      : '';
    return {
      allowed: false,
      code: 'PATIENT_IN_EXAM_WITH_OTHER_DOCTOR',
      message: `Bệnh nhân hiện đang được ${otherDoctorLabel} khám${codeSuffix}. Bạn không thể thực hiện khám, tạo bệnh án, chỉ định xét nghiệm hay kê đơn thuốc khi lượt khám kia chưa kết thúc.`,
      appointment: null,
      blockingAppointment: otherDoctorExamining,
    };
  }

  const isEligibleActiveToday = (apt: ClinicalAppointmentCandidate) => {
    if (!isActiveClinicalStatus(apt.status)) return false;
    if (isExaminingStatus(apt.status)) return true;
    const normalizedDate = normalizeBookingDate(apt.bookingDate);
    if (!normalizedDate) return true;
    return normalizedDate === todayIso;
  };

  const isEligibleTodayUnpaidCompleted = (apt: ClinicalAppointmentCandidate) => {
    if (!allowTodayUnpaidCompleted) return false;
    if (!isCompletedAppointmentStatus(apt.status)) return false;
    const normalizedDate = normalizeBookingDate(apt.bookingDate);
    if (normalizedDate !== todayIso) return false;
    return !isClosedInvoice(apt.invoice);
  };

  // 3. Nếu chỉ định rõ appointmentId -> kiểm tra chặt chẽ bản ghi đó
  if (appointmentId && Number.isSafeInteger(appointmentId) && appointmentId > 0) {
    const explicit = patientAppointments.find((apt) => apt.id === appointmentId) || null;
    if (!explicit) {
      return {
        allowed: false,
        code: 'APPOINTMENT_NOT_FOUND',
        message: 'Không tìm thấy lịch hẹn hợp lệ của bệnh nhân.',
        appointment: null,
      };
    }
    if (explicit.doctorId !== doctorId) {
      return {
        allowed: false,
        code: 'APPOINTMENT_WRONG_OWNER',
        message: 'Lịch hẹn này thuộc bác sĩ khác, bạn không có quyền thực hiện thao tác khám.',
        appointment: null,
      };
    }

    if (action === 'medical_record' && explicit.examination) {
      return {
        allowed: false,
        code: 'APPOINTMENT_ALREADY_HAS_RECORD',
        message: 'Lịch hẹn này đã được tạo hồ sơ bệnh án trước đó.',
        appointment: null,
      };
    }

    if (isActiveClinicalStatus(explicit.status)) {
      const normalizedDate = normalizeBookingDate(explicit.bookingDate);
      if (!isExaminingStatus(explicit.status) && normalizedDate && normalizedDate > todayIso) {
        return {
          allowed: false,
          code: 'APPOINTMENT_FUTURE_DATE',
          message: `Lịch hẹn này thuộc ngày ${explicit.bookingDate} (chưa đến ngày khám). Không thể thực hiện khám trước hẹn.`,
          appointment: null,
        };
      }
      return { allowed: true, appointment: explicit };
    }

    if (isEligibleTodayUnpaidCompleted(explicit)) {
      return { allowed: true, appointment: explicit };
    }

    const blocked = buildBlockedStatusMessage(explicit.status, action);
    return {
      allowed: false,
      code: blocked.code,
      message: blocked.message,
      appointment: null,
    };
  }

  // 4. Không truyền appointmentId -> tìm lịch hẹn hợp lệ của CHÍNH bác sĩ hiện tại
  const ownAppointments = patientAppointments.filter((apt) => apt.doctorId === doctorId);

  const activeOwn = sortClinicalCandidates(
    ownAppointments.filter((apt) => {
      if (!isEligibleActiveToday(apt)) return false;
      if (action === 'medical_record' && apt.examination) return false;
      return true;
    })
  );

  if (activeOwn.length > 0) {
    return { allowed: true, appointment: activeOwn[0] };
  }

  // Nếu tạo bệnh án mà lịch đang khám của chính bác sĩ đã có bệnh án rồi -> báo rõ
  if (action === 'medical_record') {
    const activeWithRecord = ownAppointments.find(
      (apt) => isEligibleActiveToday(apt) && Boolean(apt.examination)
    );
    if (activeWithRecord) {
      return {
        allowed: false,
        code: 'APPOINTMENT_ALREADY_HAS_RECORD',
        message: 'Lượt khám hiện tại của bệnh nhân với bạn đã có hồ sơ bệnh án.',
        appointment: null,
      };
    }
  }

  // Cho phép bước tiếp nối (XN / Kê đơn) trên lịch vừa hoàn thành trong hôm nay của chính bác sĩ khi hóa đơn chưa đóng
  const todayUnpaidCompleted = ownAppointments.find(isEligibleTodayUnpaidCompleted);
  if (todayUnpaidCompleted) {
    return { allowed: true, appointment: todayUnpaidCompleted };
  }

  // Trả về thông báo cụ thể theo lịch gần nhất của bác sĩ này với bệnh nhân
  const latestOwn = ownAppointments[0];
  if (latestOwn) {
    const normalizedDate = normalizeBookingDate(latestOwn.bookingDate);
    if (isActiveClinicalStatus(latestOwn.status) && normalizedDate && normalizedDate > todayIso) {
      return {
        allowed: false,
        code: 'APPOINTMENT_FUTURE_DATE',
        message: `Lịch hẹn của bệnh nhân với bạn thuộc ngày ${latestOwn.bookingDate} (chưa đến ngày khám).`,
        appointment: null,
      };
    }
    const blocked = buildBlockedStatusMessage(latestOwn.status, action);
    return {
      allowed: false,
      code: blocked.code,
      message: blocked.message,
      appointment: null,
    };
  }

  return {
    allowed: false,
    code: 'NO_ACTIVE_APPOINTMENT',
    message:
      'Bệnh nhân hiện không có lịch hẹn đã check-in hoặc đang khám với bạn. Không thể thực hiện thao tác khám lâm sàng.',
    appointment: null,
  };
}

/**
 * Kiểm tra một phiếu xét nghiệm có thuộc đúng bác sĩ (và đúng lượt khám nếu có) hay không.
 */
export function doesLabTestBelongToDoctor(
  labTest: { doctorName?: string | null; notes?: string | null },
  doctorId: number,
  doctorFullName?: string | null
): boolean {
  const notesData = parseLabNotesJson(labTest.notes);
  if (notesData && Number.isSafeInteger(notesData.doctorId) && notesData.doctorId > 0) {
    return notesData.doctorId === doctorId;
  }
  const testDoctorKey = normalizeDoctorNameKey(labTest.doctorName);
  const currentDoctorKey = normalizeDoctorNameKey(doctorFullName);
  if (!testDoctorKey || !currentDoctorKey) return false;
  return testDoctorKey === currentDoctorKey;
}
