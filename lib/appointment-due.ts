import {
  normalizeBookingDate,
  parseBookingTime,
  storedBookingDate,
  vietnamDateTime,
} from '@/lib/booking-utils';

export const APPOINTMENT_OVERDUE_GRACE_MINUTES = 30;
export const OVERDUE_APPOINTMENT_STATUS = 'QUÁ HẠN';
export const OVERDUE_APPOINTMENT_UI_LABEL = 'Quá hạn';

export const OVERDUE_PATIENT_NOTIFICATION_TITLE = 'Lịch hẹn khám đã quá hạn';
export const OVERDUE_DOCTOR_NOTIFICATION_TITLE = 'Lịch hẹn bệnh nhân đã quá hạn';
export const OVERDUE_RECEPTIONIST_NOTIFICATION_TITLE = 'Lịch hẹn quá hạn chưa check-in';

export const OVERDUE_STATUS_ALIASES = ['QUÁ HẠN', 'Quá hạn'] as const;

// Trạng thái chưa check-in: quá hạn ngay sau khi qua khung giờ khám (+ 30 phút ân hạn)
export const UNCHECKED_OVERDUE_STATUSES = [
  'CHỜ XÁC NHẬN',
  'Đã đặt',
  'Chờ xác nhận',
] as const;

// Trạng thái đã check-in/cấp số nhưng trôi sang ngày mới mà vẫn chưa hoàn tất khám
export const CHECKED_IN_STALE_STATUSES = [
  'ĐÃ XÁC NHẬN',
  'ĐÃ CẤP SỐ',
  'Đã xác nhận',
  'Đã check-in',
] as const;

export const OVERDUE_CANDIDATE_STATUSES = [
  ...UNCHECKED_OVERDUE_STATUSES,
  ...CHECKED_IN_STALE_STATUSES,
] as const;

export interface AppointmentOverdueEvaluation {
  isAlreadyOverdue: boolean;
  isOverdue: boolean;
  shouldTransition: boolean;
  shouldIncrementNoShow: boolean;
  wasCheckedIn: boolean;
  reason: 'PAST_DATE' | 'PAST_SLOT_TODAY' | null;
  normalizedDate: string | null;
  displayDate: string;
  deadlineMinutes: number | null;
}

export function isOverdueAppointmentStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return (OVERDUE_STATUS_ALIASES as readonly string[]).includes(status.trim());
}

export function isUncheckedAppointmentStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return (UNCHECKED_OVERDUE_STATUSES as readonly string[]).includes(status.trim());
}

export function isCheckedInStaleCandidateStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return (CHECKED_IN_STALE_STATUSES as readonly string[]).includes(status.trim());
}

/**
 * Đánh giá một lịch hẹn đã quá hạn khám hay chưa theo múi giờ Việt Nam (UTC+7).
 * - Lịch chưa check-in: quá hạn nếu ngày khám < hôm nay, HOẶC đúng hôm nay và giờ hiện tại >= giờ kết thúc (hoặc giờ bắt đầu + 30 phút).
 * - Lịch đã check-in / cấp số: chỉ coi là quá hạn khi ngày khám < hôm nay (không tự đóng bệnh nhân đang ngồi chờ trong ngày).
 */
export function evaluateAppointmentOverdue(
  bookingDate: string,
  bookingTime: string,
  currentStatus: string | null | undefined,
  now: Date = new Date()
): AppointmentOverdueEvaluation {
  const normalizedDate = normalizeBookingDate(bookingDate);
  const displayDate = normalizedDate ? storedBookingDate(normalizedDate) : bookingDate;
  const trimmedStatus = (currentStatus || '').trim();

  if (isOverdueAppointmentStatus(trimmedStatus)) {
    return {
      isAlreadyOverdue: true,
      isOverdue: true,
      shouldTransition: false,
      shouldIncrementNoShow: false,
      wasCheckedIn: false,
      reason: null,
      normalizedDate,
      displayDate,
      deadlineMinutes: null,
    };
  }

  const isUnchecked = isUncheckedAppointmentStatus(trimmedStatus);
  const isCheckedInStale = isCheckedInStaleCandidateStatus(trimmedStatus);

  if (!isUnchecked && !isCheckedInStale) {
    return {
      isAlreadyOverdue: false,
      isOverdue: false,
      shouldTransition: false,
      shouldIncrementNoShow: false,
      wasCheckedIn: false,
      reason: null,
      normalizedDate,
      displayDate,
      deadlineMinutes: null,
    };
  }

  if (!normalizedDate) {
    return {
      isAlreadyOverdue: false,
      isOverdue: false,
      shouldTransition: false,
      shouldIncrementNoShow: false,
      wasCheckedIn: isCheckedInStale,
      reason: null,
      normalizedDate: null,
      displayDate,
      deadlineMinutes: null,
    };
  }

  const current = vietnamDateTime(now);
  const slot = parseBookingTime(bookingTime);
  const hasExplicitEnd = typeof bookingTime === 'string' && bookingTime.includes('-');
  const deadlineMinutes = slot
    ? hasExplicitEnd
      ? slot.end
      : Math.min(24 * 60, slot.start + APPOINTMENT_OVERDUE_GRACE_MINUTES)
    : null;

  if (normalizedDate < current.date) {
    return {
      isAlreadyOverdue: false,
      isOverdue: true,
      shouldTransition: true,
      shouldIncrementNoShow: isUnchecked,
      wasCheckedIn: isCheckedInStale,
      reason: 'PAST_DATE',
      normalizedDate,
      displayDate,
      deadlineMinutes,
    };
  }

  if (
    normalizedDate === current.date &&
    isUnchecked &&
    deadlineMinutes !== null &&
    current.minutes >= deadlineMinutes
  ) {
    return {
      isAlreadyOverdue: false,
      isOverdue: true,
      shouldTransition: true,
      shouldIncrementNoShow: true,
      wasCheckedIn: false,
      reason: 'PAST_SLOT_TODAY',
      normalizedDate,
      displayDate,
      deadlineMinutes,
    };
  }

  return {
    isAlreadyOverdue: false,
    isOverdue: false,
    shouldTransition: false,
    shouldIncrementNoShow: false,
    wasCheckedIn: isCheckedInStale,
    reason: null,
    normalizedDate,
    displayDate,
    deadlineMinutes,
  };
}

function cleanDoctorName(doctorName: string | null | undefined): string {
  const cleaned = (doctorName || 'Bác sĩ').replace(/^BS\.?\s*/i, '').trim();
  return cleaned || 'Bác sĩ';
}

export function buildOverduePatientNotificationMessage(params: {
  appointmentCode?: string | null;
  appointmentId: number;
  specialty: string;
  doctorName?: string | null;
  bookingDate: string;
  bookingTime: string;
  wasCheckedIn?: boolean;
}): string {
  const codeLabel = params.appointmentCode || `#${params.appointmentId}`;
  const doctor = cleanDoctorName(params.doctorName);
  const reasonText = params.wasCheckedIn
    ? 'đã quá ngày khám nhưng chưa hoàn tất lượt khám'
    : 'đã quá giờ khám do chưa check-in đúng hẹn';
  return `Lịch hẹn ${codeLabel} (${params.specialty} - BS. ${doctor}) ngày ${params.bookingDate} lúc ${params.bookingTime} ${reasonText}. Hệ thống đã tự động chuyển sang trạng thái Quá hạn — vui lòng đặt lại lịch khám mới nếu bạn vẫn có nhu cầu.`;
}

export function buildOverdueDoctorNotificationMessage(params: {
  appointmentCode?: string | null;
  appointmentId: number;
  patientName: string;
  bookingDate: string;
  bookingTime: string;
  wasCheckedIn?: boolean;
}): string {
  const codeLabel = params.appointmentCode || `#${params.appointmentId}`;
  const reasonText = params.wasCheckedIn
    ? 'đã quá ngày khám mà chưa hoàn tất'
    : 'đã quá hạn do bệnh nhân không đến khám';
  return `Lịch hẹn ${codeLabel} của bệnh nhân ${params.patientName} (${params.bookingDate} lúc ${params.bookingTime}) ${reasonText}. Hệ thống đã tự động chuyển sang trạng thái Quá hạn.`;
}

export function buildOverdueReceptionistNotificationMessage(params: {
  appointmentCode?: string | null;
  appointmentId: number;
  patientName: string;
  doctorName?: string | null;
  bookingDate: string;
  bookingTime: string;
  wasCheckedIn?: boolean;
}): string {
  const codeLabel = params.appointmentCode || `#${params.appointmentId}`;
  const doctor = cleanDoctorName(params.doctorName);
  const reasonText = params.wasCheckedIn
    ? 'đã quá ngày khám nhưng chưa hoàn tất'
    : 'đã quá giờ hẹn và bệnh nhân chưa check-in';
  return `Lịch hẹn ${codeLabel} của bệnh nhân ${params.patientName} (BS. ${doctor}, ${params.bookingDate} lúc ${params.bookingTime}) ${reasonText}. Hệ thống đã tự động cập nhật trạng thái Quá hạn.`;
}
