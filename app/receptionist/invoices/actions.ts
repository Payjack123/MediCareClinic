'use server';

import prisma from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import { ARRIVED_APPOINTMENT_STATUSES } from '@/lib/billing';

export async function getInvoices(searchQuery: string, statusFilter: string) {
  try {
    // Chỉ hiển thị hóa đơn đã thanh toán hoặc thuộc lịch hẹn lễ tân đã xác nhận đến
    const arrivalFilter = {
      OR: [
        { status: 'Đã thanh toán' },
        { appointmentId: null },
        { appointment: { status: { in: [...ARRIVED_APPOINTMENT_STATUSES] } } },
      ],
    };

    const andConditions: any[] = [arrivalFilter];
    if (statusFilter && statusFilter !== 'ALL') {
      andConditions.push({ status: statusFilter });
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

    const formattedData = invoices.map(inv => ({
      id: inv.id,
      invoiceCode: inv.invoiceCode,
      patientName: inv.patient.fullName,
      patientCode: inv.patient.patientProfile?.patientCode || `BN${inv.patient.id}`,
      phone: inv.patient.phone,
      doctorName: inv.doctor?.fullName || 'N/A',
      totalAmount: inv.totalAmount,
      insuranceAmount: inv.insuranceAmount,
      finalAmount: inv.finalAmount,
      status: inv.status, // "Chờ thanh toán", "Đã thanh toán", "Hủy"
      createdAt: inv.createdAt.toISOString(),
      items: inv.items.map(item => ({
        id: item.id,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
        total: item.total
      }))
    }));

    return { success: true, data: formattedData };
  } catch (error) {
    console.error('Lỗi khi lấy danh sách hóa đơn:', error);
    return { success: false, data: [], message: 'Đã xảy ra lỗi hệ thống' };
  }
}
