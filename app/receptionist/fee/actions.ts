'use server';

import prisma from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import {
  BILLABLE_APPOINTMENT_STATUSES,
  syncOverdueInvoicesAndNotify,
  UNPAID_INVOICE_STATUSES,
} from '@/lib/billing';
import {
  AWAITING_CONFIRMATION_INVOICE_STATUS,
  evaluateInvoiceDueStatus,
  formatVietnamDateTime,
} from '@/lib/invoice-due';
import { generateUniquePaymentRef, withUniqueCodeRetry } from '@/lib/code-generator';
import { createNotification } from '@/app/actions/notifications';
import { markReceptionistPaymentNotificationsRead } from '@/lib/notification-helpers';

interface RawFeeInvoice {
  id: number;
  invoiceCode: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  totalAmount: number;
  insuranceAmount: number;
  finalAmount: number;
  paymentMethod: string | null;
  patient?: {
    id: number;
    fullName: string;
    phone?: string | null;
    patientProfile?: {
      patientCode?: string | null;
      bhyt?: string | null;
    } | null;
  } | null;
  appointment?: {
    bookingDate?: string;
    specialty?: string;
  } | null;
  items?: Array<{
    id: number;
    name: string;
    price: number;
    quantity: number;
    total: number;
  }>;
}

function formatFeeInvoice(invoice: RawFeeInvoice) {
  const hasInsurance = !!invoice.patient?.patientProfile?.bhyt;
  const dueEval = evaluateInvoiceDueStatus(invoice.createdAt, invoice.status);
  const isAwaitingConfirmation = dueEval.isAwaitingConfirmation;

  return {
    id: invoice.id,
    invoiceCode: invoice.invoiceCode,
    status: isAwaitingConfirmation
      ? AWAITING_CONFIRMATION_INVOICE_STATUS
      : dueEval.isOverdue
        ? 'Quá hạn'
        : 'Chờ thanh toán',
    isAwaitingConfirmation,
    requestedPaymentMethod: isAwaitingConfirmation ? (invoice.paymentMethod || 'Tiền mặt') : null,
    requestedAt: isAwaitingConfirmation ? formatVietnamDateTime(invoice.updatedAt || invoice.createdAt) : null,
    isOverdue: dueEval.isOverdue,
    overdueDays: dueEval.overdueDays,
    remainingDays: dueEval.remainingDays,
    date: dueEval.issuedDate,
    dueDate: dueEval.dueDate,
    dueDateTime: dueEval.dueDateTime,
    specialty: invoice.appointment?.specialty || 'Khám bệnh',
    patient: {
      id: invoice.patient?.patientProfile?.patientCode || `BN${invoice.patient?.id}`,
      name: invoice.patient?.fullName || 'Bệnh nhân',
      phone: invoice.patient?.phone || 'Chưa cập nhật',
      insurance: hasInsurance,
      bhytCode: invoice.patient?.patientProfile?.bhyt || null,
    },
    items: (invoice.items || []).map((item) => ({
      id: item.id,
      name: item.name,
      price: item.price,
      quantity: item.quantity,
      total: item.total,
      type: 'service',
    })),
    totalAmount: invoice.totalAmount,
    insuranceAmount: invoice.insuranceAmount,
    finalAmount: invoice.finalAmount,
  };
}

export async function getUnpaidInvoices() {
  try {
    await syncOverdueInvoicesAndNotify();
    const invoices = await prisma.invoice.findMany({
      where: {
        status: { in: [...UNPAID_INVOICE_STATUSES] },
        OR: [
          { appointmentId: null },
          { appointment: { status: { in: [...BILLABLE_APPOINTMENT_STATUSES] } } },
        ],
      },
      include: {
        patient: {
          include: {
            patientProfile: true,
          },
        },
        appointment: {
          select: {
            bookingDate: true,
            specialty: true,
          },
        },
        items: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    const formatted = invoices.map(formatFeeInvoice);
    // Ưu tiên cao nhất: hóa đơn bệnh nhân đang chờ lễ tân xác nhận -> hóa đơn quá hạn -> mới nhất
    formatted.sort(
      (a, b) =>
        Number(b.isAwaitingConfirmation) - Number(a.isAwaitingConfirmation) ||
        Number(b.isOverdue) - Number(a.isOverdue)
    );

    return { success: true, data: formatted };
  } catch (error) {
    console.error('Error fetching unpaid invoices:', error);
    return { success: false, data: [], message: 'Không thể tải danh sách hóa đơn chưa thanh toán.' };
  }
}

export async function getInvoiceForFeeByIdOrCode(idOrCode: string) {
  try {
    const clean = decodeURIComponent(idOrCode || '').trim();
    if (!clean) {
      return { success: false, message: 'Mã hóa đơn không hợp lệ.' };
    }

    await syncOverdueInvoicesAndNotify();

    const numericId = /^\d+$/.test(clean) ? parseInt(clean, 10) : null;
    const invoice = await prisma.invoice.findFirst({
      where: {
        OR: [
          ...(numericId !== null ? [{ id: numericId }] : []),
          { invoiceCode: clean },
        ],
      },
      include: {
        patient: {
          include: {
            patientProfile: true,
          },
        },
        appointment: {
          select: {
            bookingDate: true,
            specialty: true,
          },
        },
        items: true,
      },
    });

    if (!invoice) {
      return { success: false, message: 'Không tìm thấy hóa đơn phù hợp.' };
    }

    return {
      success: true,
      data: {
        ...formatFeeInvoice(invoice),
        isPaid: invoice.status === 'Đã thanh toán' || invoice.status === 'ĐÃ THANH TOÁN',
        paymentRef: invoice.paymentRef || null,
        paymentMethod: invoice.paymentMethod || null,
      },
    };
  } catch (error) {
    console.error('Error fetching invoice for fee:', error);
    return { success: false, message: 'Lỗi hệ thống khi tải thông tin hóa đơn.' };
  }
}

export async function searchInvoice(query: string) {
  try {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      return { success: false, message: 'Vui lòng nhập từ khóa tìm kiếm' };
    }

    // Chỉ tìm hóa đơn chưa thanh toán của các lượt khám bác sĩ đã hoàn tất
    const invoices = await prisma.invoice.findMany({
      where: {
        AND: [
          {
            OR: [
              { invoiceCode: { contains: cleanQuery } },
              { patient: { fullName: { contains: cleanQuery } } },
              { patient: { phone: { contains: cleanQuery } } },
              { patient: { patientProfile: { patientCode: { contains: cleanQuery } } } },
            ],
          },
          { status: { in: [...UNPAID_INVOICE_STATUSES] } },
          {
            OR: [
              { appointmentId: null },
              { appointment: { status: { in: [...BILLABLE_APPOINTMENT_STATUSES] } } },
            ],
          },
        ],
      },
      include: {
        patient: {
          include: {
            patientProfile: true,
          },
        },
        appointment: {
          select: {
            bookingDate: true,
            specialty: true,
          },
        },
        items: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    if (invoices.length === 0) {
      return { success: false, message: 'Không tìm thấy hóa đơn chưa thanh toán nào phù hợp.' };
    }

    return { success: true, data: formatFeeInvoice(invoices[0]) };
  } catch (error) {
    console.error('Error searching invoice:', error);
    return { success: false, message: 'Lỗi hệ thống khi tìm kiếm hóa đơn.' };
  }
}

export async function payInvoice(invoiceId: number, paymentMethod: string) {
  try {
    const paymentMethodMap: Record<string, string> = {
      cash: 'Tiền mặt',
      transfer: 'Chuyển khoản',
      qr: 'QR Code',
      card: 'Thẻ POS',
    };

    const method = paymentMethodMap[paymentMethod] || 'Khác';
    const existingInvoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { paymentRef: true },
    });

    const updatedInvoice = existingInvoice?.paymentRef
      ? await prisma.invoice.update({
          where: { id: invoiceId },
          data: {
            status: 'Đã thanh toán',
            paymentMethod: method,
            paymentDate: new Date(),
            paymentRef: existingInvoice.paymentRef,
          },
          include: {
            appointment: true,
          },
        })
      : await withUniqueCodeRetry(
          (attempt) => generateUniquePaymentRef(prisma, invoiceId, attempt),
          (paymentRef) =>
            prisma.invoice.update({
              where: { id: invoiceId },
              data: {
                status: 'Đã thanh toán',
                paymentMethod: method,
                paymentDate: new Date(),
                paymentRef,
              },
              include: {
                appointment: true,
              },
            }),
          'paymentRef'
        );
    const paymentRef = updatedInvoice.paymentRef || '';

    if (updatedInvoice.appointmentId) {
      await prisma.appointment.update({
        where: { id: updatedInvoice.appointmentId },
        data: {
          paymentStatus: 'ĐÃ THANH TOÁN',
          paymentMethod: method,
        },
      });
    }

    // Gửi thông báo xác nhận thanh toán cho Bệnh nhân & đánh dấu đã đọc thông báo chờ xác nhận phía Lễ tân
    await Promise.all([
      createNotification(
        updatedInvoice.patientId,
        'Lễ tân đã xác nhận thanh toán viện phí',
        `Hóa đơn ${updatedInvoice.invoiceCode} (Mã biên lai: ${updatedInvoice.paymentRef || paymentRef}) với số tiền ${updatedInvoice.finalAmount.toLocaleString('vi-VN')} ₫ đã được lễ tân xác nhận thanh toán (${method}).`,
        'PAYMENT',
        `/patient/payments/invoices/details?id=${updatedInvoice.invoiceCode}`
      ),
      markReceptionistPaymentNotificationsRead(updatedInvoice.invoiceCode),
    ]);

    revalidatePath('/receptionist/dashboard');
    revalidatePath('/receptionist/fee');
    revalidatePath('/receptionist/invoices');
    revalidatePath('/receptionist/notifications');
    revalidatePath('/receptionist/reports');
    revalidatePath('/patient/payments/history');
    revalidatePath('/patient/payments/invoices/pending');
    revalidatePath('/patient/payments/invoices/checkout');
    revalidatePath('/patient/payments/invoices/details');
    revalidatePath('/patient/notifications');
    revalidatePath('/patient/dashboard');

    return {
      success: true,
      message: 'Thanh toán thành công',
      invoiceCode: updatedInvoice.invoiceCode,
      paymentRef: updatedInvoice.paymentRef || paymentRef,
    };
  } catch (error) {
    console.error('Error paying invoice:', error);
    return { success: false, message: 'Lỗi hệ thống khi xử lý thanh toán.' };
  }
}

export async function rejectPaymentConfirmation(invoiceId: number, reason?: string) {
  try {
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        invoiceCode: true,
        patientId: true,
        finalAmount: true,
        status: true,
        createdAt: true,
      },
    });

    if (!invoice) {
      return { success: false, message: 'Không tìm thấy hóa đơn cần xử lý.' };
    }

    if (invoice.status === 'Đã thanh toán' || invoice.status === 'ĐÃ THANH TOÁN') {
      return { success: false, message: 'Hóa đơn này đã được thanh toán hoàn tất.' };
    }

    if (invoice.status === 'Hủy' || invoice.status === 'Đã hủy') {
      return { success: false, message: 'Hóa đơn này đã bị hủy.' };
    }

    const dueEval = evaluateInvoiceDueStatus(invoice.createdAt, 'Chờ thanh toán');
    const revertedStatus = dueEval.isOverdue ? 'Quá hạn' : 'Chờ thanh toán';
    const cleanReason = (reason || '').trim();

    await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        status: revertedStatus,
        paymentMethod: null,
      },
    });

    const reasonText = cleanReason
      ? ` — Lý do: ${cleanReason}`
      : ' do chưa ghi nhận được tiền thanh toán tại quầy / tài khoản phòng khám';

    await Promise.all([
      createNotification(
        invoice.patientId,
        'Lễ tân chưa xác nhận thanh toán hóa đơn',
        `Yêu cầu thanh toán hóa đơn ${invoice.invoiceCode} (${invoice.finalAmount.toLocaleString('vi-VN')} ₫) chưa được lễ tân xác nhận${reasonText}. Vui lòng đến quầy lễ tân đối chiếu hoặc thanh toán lại.`,
        'WARNING',
        `/patient/payments/invoices/checkout?id=${invoice.invoiceCode}`
      ),
      markReceptionistPaymentNotificationsRead(invoice.invoiceCode),
    ]);

    revalidatePath('/receptionist/dashboard');
    revalidatePath('/receptionist/fee');
    revalidatePath('/receptionist/invoices');
    revalidatePath('/receptionist/notifications');
    revalidatePath('/patient/payments/history');
    revalidatePath('/patient/payments/invoices/pending');
    revalidatePath('/patient/payments/invoices/checkout');
    revalidatePath('/patient/payments/invoices/details');
    revalidatePath('/patient/notifications');
    revalidatePath('/patient/dashboard');

    return {
      success: true,
      status: revertedStatus,
      message: `Đã hủy yêu cầu xác nhận và đưa hóa đơn #${invoice.invoiceCode} về trạng thái "${revertedStatus}".`,
    };
  } catch (error) {
    console.error('Error rejecting payment confirmation:', error);
    return { success: false, message: 'Lỗi hệ thống khi từ chối xác nhận thanh toán.' };
  }
}
