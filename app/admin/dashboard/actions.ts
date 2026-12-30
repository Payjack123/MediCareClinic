// app/admin/dashboard/actions.ts
'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import dayjs from 'dayjs';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';

export async function getAdminDashboardData() {
  try {
    // 1. Kiểm tra quyền Admin
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    const userRole = cookieStore.get('user_role')?.value;

    if (!userIdStr || userRole !== 'admin') {
      return { success: false, message: 'Không có quyền truy cập' };
    }

    await syncOverdueAppointmentsAndNotify();

    // 2. Truy vấn song song toàn bộ dữ liệu KPI, biểu đồ và danh sách gần đây
    const today = dayjs();
    const last7Days = Array.from({ length: 7 }).map((_, i) => today.subtract(6 - i, 'day').format('YYYY-MM-DD'));

    const [
      totalPatients,
      totalAppointments,
      totalInvoices,
      revenueAgg,
      apptsBySpec,
      invoicesWithAppt,
      apptsLast7Days,
      upcomingAppointmentsRaw,
      recentInvoicesRaw,
      recentNotifications,
    ] = await Promise.all([
      prisma.user.count({ where: { role: 'PATIENT' } }),
      prisma.appointment.count(),
      prisma.invoice.count(),
      prisma.invoice.aggregate({ _sum: { finalAmount: true } }),
      prisma.appointment.groupBy({
        by: ['specialty'],
        _count: { specialty: true },
        orderBy: { _count: { specialty: 'desc' } },
        take: 6
      }),
      prisma.invoice.findMany({
        where: { status: 'Đã thanh toán' },
        select: {
          finalAmount: true,
          appointment: { select: { specialty: true } }
        }
      }),
      prisma.appointment.findMany({
        where: { bookingDate: { in: last7Days } },
        select: { bookingDate: true }
      }),
      prisma.appointment.findMany({
        take: 5,
        orderBy: [
          { bookingDate: 'asc' },
          { bookingTime: 'asc' }
        ],
        where: {
          status: { notIn: ['HOÀN THÀNH', 'ĐÃ HỦY', 'QUÁ HẠN', 'BỎ LƯỢT'] }
        },
        select: {
          id: true,
          bookingTime: true,
          patientId: true,
          status: true,
          patient: { select: { fullName: true } },
          doctor: { select: { fullName: true } }
        }
      }),
      prisma.invoice.findMany({
        take: 5,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          invoiceCode: true,
          finalAmount: true,
          status: true,
          patient: { select: { fullName: true } }
        }
      }),
      prisma.notification.findMany({
        take: 5,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          message: true,
          type: true,
          createdAt: true
        }
      }),
    ]);

    const totalRevenue = revenueAgg._sum.finalAmount ?? 0;

    // 3. Cơ cấu bệnh nhân (hoặc lịch hẹn) theo khoa
    const patientsBySpecialty = apptsBySpec.map(s => ({
      name: s.specialty || 'Khác',
      percentage: totalAppointments > 0 ? Math.round((s._count.specialty / totalAppointments) * 100) : 0
    }));

    // 4. Doanh thu theo khoa
    const revenueMap: Record<string, number> = {};
    invoicesWithAppt.forEach(inv => {
      const spec = inv.appointment?.specialty || 'Khác';
      revenueMap[spec] = (revenueMap[spec] || 0) + inv.finalAmount;
    });

    const revenueBySpecialty = Object.entries(revenueMap).map(([name, amount]) => ({
      name,
      amount
    })).sort((a, b) => b.amount - a.amount).slice(0, 5);

    // 5. Lịch khám 7 ngày qua (để vẽ biểu đồ)
    const apptCountByDayMap: Record<string, number> = {};
    apptsLast7Days.forEach(a => {
      apptCountByDayMap[a.bookingDate] = (apptCountByDayMap[a.bookingDate] || 0) + 1;
    });

    const appointmentsByDay = last7Days.map(date => ({
      day: dayjs(date).format('DD/MM'),
      count: apptCountByDayMap[date] || 0
    }));

    // 6. Lịch hẹn sắp tới
    const upcomingAppointments = upcomingAppointmentsRaw.map(app => ({
      id: app.id,
      time: app.bookingTime,
      patientCode: `BN${app.patientId.toString().padStart(5, '0')}`,
      patientName: app.patient.fullName,
      doctorName: app.doctor.fullName,
      status: app.status
    }));

    // 7. Hóa đơn gần đây
    const recentInvoices = recentInvoicesRaw.map(inv => ({
      id: inv.id,
      invoiceCode: inv.invoiceCode,
      patientName: inv.patient.fullName,
      amount: inv.finalAmount,
      status: inv.status
    }));

    return {
      success: true,
      data: {
        kpis: {
          patients: totalPatients,
          appointments: totalAppointments,
          revenue: totalRevenue,
          invoices: totalInvoices
        },
        patientsBySpecialty,
        revenueBySpecialty,
        appointmentsByDay,
        upcomingAppointments,
        recentInvoices,
        recentNotifications
      }
    };
  } catch (error) {
    console.error("Lỗi lấy dữ liệu Admin:", error);
    return { success: false, message: 'Lỗi máy chủ' };
  }
}