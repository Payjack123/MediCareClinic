'use server';

import prisma from '@/lib/prisma';
import { BILLABLE_APPOINTMENT_STATUSES, syncOverdueInvoicesAndNotify } from '@/lib/billing';
import { evaluateInvoiceDueStatus, formatVietnamDate, formatVietnamDateTime } from '@/lib/invoice-due';

export async function getInvoices(searchQuery: string, statusFilter: string) {
  try {
    await syncOverdueInvoicesAndNotify();

    // Hiển thị hóa đơn đã thanh toán, đã hủy (đối soát), hoặc thuộc lượt khám bác sĩ đã hoàn tất
    const arrivalFilter = {
      OR: [
        { status: { in: ['Đã thanh toán', 'Đã hủy', 'Hủy'] } },
        { appointmentId: null },
        { appointment: { status: { in: [...BILLABLE_APPOINTMENT_STATUSES] } } },
      ],
    };

    const andConditions: any[] = [arrivalFilter];
    if (statusFilter && statusFilter !== 'ALL') {
      if (statusFilter === 'Hủy' || statusFilter === 'Đã hủy') {
        andConditions.push({ status: { in: ['Hủy', 'Đã hủy'] } });
      } else {
        andConditions.push({ status: statusFilter });
      }
    }

    if (searchQuery) {
      andConditions.push({
        OR: [
          { invoiceCode: { contains: searchQuery } },
          { patient: { fullName: { contains: searchQuery } } },
          { patient: { phone: { contains: searchQuery } } },
          { patient: { patientProfile: { patientCode: { contains: searchQuery } } } },
        ],
      });
    }

    const whereClause: any = { AND: andConditions };

    const invoices = await prisma.invoice.findMany({
      where: whereClause,
      include: {
        patient: {
          include: {
            patientProfile: true
          }
        },
        doctor: true,
        items: true
      },
      orderBy: {
        createdAt: 'desc'
      },
      take: 50 // Limit to 50 for performance in this view
    });

    const formattedData = invoices.map((inv) => {
      const dueEval = evaluateInvoiceDueStatus(inv.createdAt, inv.status);
      const isPaid = dueEval.effectiveStatus === 'Đã thanh toán' || dueEval.effectiveStatus === 'ĐÃ THANH TOÁN';
      const paidAt = isPaid ? (inv.paymentDate || inv.updatedAt) : null;
      const paymentTimeFormatted = paidAt
        ? new Date(paidAt).toLocaleTimeString('vi-VN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            timeZone: 'Asia/Ho_Chi_Minh',
          })
        : null;
      return {
        id: inv.id,
        invoiceCode: inv.invoiceCode,
        patientName: inv.patient.fullName,
        patientCode: inv.patient.patientProfile?.patientCode || `BN${inv.patient.id}`,
        phone: inv.patient.phone,
        doctorName: inv.doctor?.fullName || 'N/A',
        totalAmount: inv.totalAmount,
        insuranceAmount: inv.insuranceAmount,
        finalAmount: inv.finalAmount,
        status: dueEval.effectiveStatus, // "Chờ thanh toán", "Chờ lễ tân xác nhận", "Quá hạn", "Đã thanh toán", "Hủy"
        isAwaitingConfirmation: dueEval.isAwaitingConfirmation,
        isOverdue: dueEval.isOverdue,
        overdueDays: dueEval.overdueDays,
        issuedDate: dueEval.issuedDate,
        dueDate: dueEval.dueDate,
        dueDateTime: dueEval.dueDateTime,
        paymentDate: paidAt ? paidAt.toISOString() : null,
        paymentDateFormatted: paidAt ? formatVietnamDate(paidAt) : null,
        paymentTimeFormatted,
        paymentDateTime: paidAt ? formatVietnamDateTime(paidAt) : null,
        paymentMethod: inv.paymentMethod || null,
        createdAt: inv.createdAt.toISOString(),
        items: inv.items.map(item => ({
          id: item.id,
          name: item.name,
          price: item.price,
          quantity: item.quantity,
          total: item.total
        }))
      };
    });

    return { success: true, data: formattedData };
  } catch (error) {
    console.error('Lỗi khi lấy danh sách hóa đơn:', error);
    return { success: false, data: [], message: 'Đã xảy ra lỗi hệ thống' };
  }
}
