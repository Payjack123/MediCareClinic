export const INVOICE_PAYMENT_DUE_DAYS = 3;

export const OVERDUE_INVOICE_STATUS = 'Quá hạn';
export const AWAITING_CONFIRMATION_INVOICE_STATUS = 'Chờ lễ tân xác nhận';
export const OVERDUE_INVOICE_NOTIFICATION_TITLE = 'Hóa đơn đã quá hạn thanh toán';

const PAID_OR_CLOSED_INVOICE_STATUSES = new Set([
  'Đã thanh toán',
  'ĐÃ THANH TOÁN',
  'Hủy',
  'Đã hủy',
  'ĐÃ HỦY',
  'Hoàn tiền',
]);

export interface InvoiceDueEvaluation {
  issuedAt: Date;
  dueAt: Date;
  issuedDate: string;      // DD/MM/YYYY (Asia/Ho_Chi_Minh)
  dueDate: string;         // DD/MM/YYYY (Asia/Ho_Chi_Minh)
  dueDateTime: string;     // DD/MM/YYYY HH:mm (Asia/Ho_Chi_Minh)
  isPaidOrClosed: boolean;
  isAwaitingConfirmation: boolean;
  isOverdue: boolean;
  overdueDays: number;     // >= 1 khi quá hạn, 0 khi còn hạn
  remainingDays: number;   // Số ngày còn lại làm tròn lên (>= 0)
  effectiveStatus: string;
}

export function formatVietnamDate(date: Date | string): string {
  return new Date(date).toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
}

export function formatVietnamDateTime(date: Date | string): string {
  const d = new Date(date);
  const datePart = formatVietnamDate(d);
  const timePart = d.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Ho_Chi_Minh',
  });
  return `${datePart} ${timePart}`;
}

export function isInvoicePaidOrClosed(status: string | null | undefined): boolean {
  if (!status) return false;
  return PAID_OR_CLOSED_INVOICE_STATUSES.has(status.trim());
}

export function isAwaitingConfirmationStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return status.trim() === AWAITING_CONFIRMATION_INVOICE_STATUS;
}

/**
 * Hạn thanh toán tối đa 3 ngày (72 giờ) kể từ lúc tạo hóa đơn.
 */
export function computeInvoiceDueAt(
  createdAt: Date | string,
  dueDays: number = INVOICE_PAYMENT_DUE_DAYS
): Date {
  const issued = new Date(createdAt);
  return new Date(issued.getTime() + dueDays * 24 * 60 * 60 * 1000);
}

/**
 * Đánh giá hạn thanh toán và trạng thái quá hạn của một hóa đơn tại thời điểm now.
 */
export function evaluateInvoiceDueStatus(
  createdAt: Date | string,
  currentStatus: string | null | undefined,
  now: Date = new Date()
): InvoiceDueEvaluation {
  const issuedAt = new Date(createdAt);
  const dueAt = computeInvoiceDueAt(issuedAt, INVOICE_PAYMENT_DUE_DAYS);
  const issuedDate = formatVietnamDate(issuedAt);
  const dueDate = formatVietnamDate(dueAt);
  const dueDateTime = formatVietnamDateTime(dueAt);

  const normalizedStatus = (currentStatus || 'Chờ thanh toán').trim();
  const isPaidOrClosed = isInvoicePaidOrClosed(normalizedStatus);
  const isAwaitingConfirmation = isAwaitingConfirmationStatus(normalizedStatus);

  if (isPaidOrClosed) {
    return {
      issuedAt,
      dueAt,
      issuedDate,
      dueDate,
      dueDateTime,
      isPaidOrClosed: true,
      isAwaitingConfirmation: false,
      isOverdue: false,
      overdueDays: 0,
      remainingDays: 0,
      effectiveStatus: normalizedStatus,
    };
  }

  const diffMs = now.getTime() - dueAt.getTime();
  const isOverdue = normalizedStatus === OVERDUE_INVOICE_STATUS || diffMs > 0;
  const overdueDays = isOverdue
    ? Math.max(1, Math.ceil(Math.max(diffMs, 1) / (24 * 60 * 60 * 1000)))
    : 0;
  const remainingDays = isOverdue
    ? 0
    : Math.max(0, Math.ceil((dueAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));

  const effectiveStatus = isAwaitingConfirmation
    ? AWAITING_CONFIRMATION_INVOICE_STATUS
    : isOverdue
      ? OVERDUE_INVOICE_STATUS
      : normalizedStatus === 'Chưa thanh toán' || normalizedStatus === 'CHƯA THANH TOÁN'
        ? 'Chờ thanh toán'
        : normalizedStatus;

  return {
    issuedAt,
    dueAt,
    issuedDate,
    dueDate,
    dueDateTime,
    isPaidOrClosed: false,
    isAwaitingConfirmation,
    isOverdue,
    overdueDays,
    remainingDays,
    effectiveStatus,
  };
}

/**
 * Nội dung thông báo khi hóa đơn đã quá hạn thanh toán (quá 3 ngày kể từ ngày tạo).
 */
export function buildOverdueInvoiceNotificationMessage(params: {
  invoiceCode: string;
  finalAmount: number;
  issuedDate: string;
  dueDateTime: string;
}): string {
  return `Hóa đơn ${params.invoiceCode} (${params.finalAmount.toLocaleString('vi-VN')} ₫, tạo ngày ${params.issuedDate}) đã quá hạn thanh toán sau ${INVOICE_PAYMENT_DUE_DAYS} ngày (hạn cuối: ${params.dueDateTime}). Vui lòng thanh toán ngay để hoàn tất công nợ viện phí.`;
}
