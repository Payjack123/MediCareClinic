'use server';

import prisma from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import { ARRIVED_APPOINTMENT_STATUSES, UNPAID_INVOICE_STATUSES } from '@/lib/billing';
import { normalizeBookingDate, vietnamDateTime } from '@/lib/booking-utils';
import { generateUniquePaymentRef, withUniqueCodeRetry } from '@/lib/code-generator';

function formatFeeInvoice(invoice: any) {
  const hasInsurance = !!invoice.patient?.patientProfile?.bhyt;
  const todayIso = vietnamDateTime().date;
  const bookingIso = invoice.appointment?.bookingDate
    ? normalizeBookingDate(invoice.appointment.bookingDate)
    : null;
  const createdIso = vietnamDateTime(invoice.createdAt).date;
  const referenceIso = bookingIso || createdIso;

  const isOverdue = invoice.status === 'Quá hạn' || (Boolean(referenceIso) && referenceIso < todayIso);

  const displayDate =
    invoice.appointment?.bookingDate ||
    new Date(invoice.createdAt).toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'Asia/Ho_Chi_Minh',
    });

  return {
    id: invoice.id,
    invoiceCode: invoice.invoiceCode,
    status: isOverdue ? 'Quá hạn' : 'Chờ thanh toán',
    isOverdue,
    date: displayDate,
    specialty: invoice.appointment?.specialty || 'Khám bệnh',
    patient: {
      id: invoice.patient?.patientProfile?.patientCode || `BN${invoice.patient?.id}`,
      name: invoice.patient?.fullName || 'Bệnh nhân',
      phone: invoice.patient?.phone || 'Chưa cập nhật',
      insurance: hasInsurance,
      bhytCode: invoice.patient?.patientProfile?.bhyt || null,
    },
    items: (invoice.items || []).map((item: any) => ({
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
    const invoices = await prisma.invoice.findMany({
      where: {
        status: { in: [...UNPAID_INVOICE_STATUSES] },
        OR: [
          { appointmentId: null },
          { appointment: { status: { in: [...ARRIVED_APPOINTMENT_STATUSES] } } },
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
    // Ưu tiên hiển thị hóa đơn quá hạn lên đầu, sau đó theo thời gian mới nhất
    formatted.sort((a, b) => Number(b.isOverdue) - Number(a.isOverdue));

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

    // Chỉ tìm hóa đơn chưa thanh toán của các lịch hẹn đã được lễ tân xác nhận đến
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
              { appointment: { status: { in: [...ARRIVED_APPOINTMENT_STATUSES] } } },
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

    revalidatePath('/receptionist/fee');
    revalidatePath('/receptionist/invoices');
    revalidatePath('/receptionist/reports');
    revalidatePath('/patient/payments/history');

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
