// app/actions/doctor.ts
'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { bookingDateAliases, vietnamDateTime } from '@/lib/booking-utils';
import { buildDoctorTodayTimeline } from '@/lib/doctor-schedule-timeline';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';

async function resolveDoctorId(): Promise<number | null> {
  const cookieStore = await cookies();
  const signedToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(signedToken);
  if (session?.uid) return session.uid;

  const userIdStr = cookieStore.get('user_id')?.value;
  if (!userIdStr) return null;
  const parsed = parseInt(userIdStr, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

// 1. LẤY DỮ LIỆU DASHBOARD
export async function getDoctorDashboardData() {
  try {
    const doctorId = await resolveDoctorId();
    if (!doctorId) return { success: false, message: 'Chưa đăng nhập' };

    // Lấy ngày & giờ hiện tại theo múi giờ Việt Nam (UTC+7), hỗ trợ cả YYYY-MM-DD và DD/MM/YYYY
    const nowVN = vietnamDateTime();
    const todayIso = nowVN.date;
    const todayAliases = bookingDateAliases(todayIso);
    const todayDisplayDate = todayAliases[1] || todayIso;

    // Lấy thông tin bác sĩ
    const doctor = await prisma.user.findUnique({
      where: { id: doctorId },
      include: { doctorProfile: { include: { specialty: true, department: true } } }
    });

    if (!doctor) return { success: false, message: 'Không tìm thấy bác sĩ' };

    await syncOverdueAppointmentsAndNotify({ doctorId });

    // Thống kê KPIs và lịch trực hôm nay song song để tối ưu tốc độ
    const [todayAppts, todaySchedules, totalPatients, prescriptions, pendingLabs] = await Promise.all([
      prisma.appointment.findMany({
        where: { doctorId, bookingDate: { in: todayAliases } },
        include: { patient: { select: { id: true, fullName: true, patientProfile: true, gender: true, dob: true } } },
        orderBy: { bookingTime: 'asc' }
      }),
      prisma.doctorSchedule.findMany({
        where: { doctorId, date: todayIso },
        include: { clinic: { include: { facility: true } } },
        orderBy: { id: 'asc' }
      }),
      prisma.appointment.groupBy({
        by: ['patientId'],
        where: { doctorId }
      }),
      prisma.prescription.count({ 
        where: { patient: { appointmentsAsPatient: { some: { doctorId } } } } 
      }),
      prisma.labTest.count({ 
        where: { doctorName: doctor.fullName, statusType: 'PENDING' } 
      })
    ]);

    const todayWorkTimeline = buildDoctorTodayTimeline(todaySchedules, todayAppts, nowVN.minutes);

    return {
      success: true,
      data: {
        doctor,
        stats: {
          todayCount: todayAppts.length,
          totalPatients: totalPatients.length,
          prescriptionsCount: prescriptions,
          pendingLabsCount: pendingLabs
        },
        appointments: todayAppts,
        todayWorkTimeline,
        todayDateLabel: todayDisplayDate,
        currentTimeMinutes: nowVN.minutes,
      }
    };
  } catch (error) {
    console.error('Lỗi lấy dữ liệu bác sĩ:', error);
    return { success: false, message: 'Lỗi server' };
  }
}