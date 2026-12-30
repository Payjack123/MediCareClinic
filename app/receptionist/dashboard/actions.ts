'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';

export async function getDashboardData() {
  try {
    await syncOverdueAppointmentsAndNotify();

    // Get today's date formatted as 'dd/MM/yyyy' using native JS
    const todayDate = new Date();
    const today = `${String(todayDate.getDate()).padStart(2, '0')}/${String(todayDate.getMonth() + 1).padStart(2, '0')}/${todayDate.getFullYear()}`;
    
    // Fetch all appointments for today
    const todayAppointments = await prisma.appointment.findMany({
      where: {
        bookingDate: today,
      },
      include: {
        patient: {
          select: { fullName: true, patientProfile: true, phone: true }
        },
        doctor: {
          select: { fullName: true }
        }
      },
      orderBy: {
        bookingTime: 'asc'
      }
    });

    // If no appointments today, we could fallback to fetch any appointments for demo purposes,
    // but in a real system we should just return empty data.
    // For better UX during development, if today has no data, let's just return the empty structure.

    // 1. Calculate Stats
    const totalAppointments = todayAppointments.length;
    
    const checkedInCount = todayAppointments.filter(
      (a) => a.status === 'ĐÃ XÁC NHẬN' || a.status === 'ĐÃ CẤP SỐ' || a.status === 'ĐANG KHÁM' || a.status === 'HOÀN THÀNH'
    ).length;
    
    const waitingCount = todayAppointments.filter(
      (a) => a.status === 'ĐÃ XÁC NHẬN' || a.status === 'ĐÃ CẤP SỐ'
    ).length;
    const examiningCount = todayAppointments.filter((a) => a.status === 'ĐANG KHÁM').length;
    const completedCount = todayAppointments.filter((a) => a.status === 'HOÀN THÀNH').length;
    const pendingCheckInCount = todayAppointments.filter((a) => a.status === 'CHỜ XÁC NHẬN').length;
    const cancelledCount = todayAppointments.filter((a) => a.status === 'ĐÃ HỦY' || a.status === 'QUÁ HẠN' || a.status === 'Quá hạn').length;

    // 2. Current Queue (Exclude Completed and Cancelled)
    const currentQueue = todayAppointments.filter(
      (a) => a.status === 'ĐÃ XÁC NHẬN' || a.status === 'ĐÃ CẤP SỐ' || a.status === 'ĐANG KHÁM' || a.status === 'CHỜ XÁC NHẬN'
    );

    // 3. Active Rooms
    // Group doctors and rooms that have active appointments ('ĐANG KHÁM', 'ĐÃ CẤP SỐ', or 'ĐÃ XÁC NHẬN')
    const activeRoomsMap = new Map();
    
    todayAppointments.forEach(app => {
      if (app.status === 'ĐANG KHÁM' || app.status === 'ĐÃ CẤP SỐ' || app.status === 'ĐÃ XÁC NHẬN') {
        const roomKey = app.room || 'Chưa xếp phòng';
        if (!activeRoomsMap.has(roomKey)) {
          activeRoomsMap.set(roomKey, {
            roomName: roomKey,
            doctorName: app.doctor.fullName,
            specialty: app.specialty,
            currentlyExamining: null,
            waitingCount: 0
          });
        }
        
        const roomData = activeRoomsMap.get(roomKey);
        if (app.status === 'ĐANG KHÁM') {
          roomData.currentlyExamining = {
            patientName: app.patient.fullName,
            patientCode: app.patient.patientProfile?.patientCode,
            time: app.bookingTime
          };
        } else if (app.status === 'ĐÃ XÁC NHẬN' || app.status === 'ĐÃ CẤP SỐ') {
          roomData.waitingCount += 1;
        }
      }
    });

    const activeRooms = Array.from(activeRoomsMap.values());

    // 4. Lấy các thông báo gần nhất của lễ tân hiện tại (thanh toán viện phí, bác sĩ hoàn tất khám...)
    const cookieStore = await cookies();
    const signedToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(signedToken);
    const userIdFromCookie = cookieStore.get('user_id')?.value;
    let receptionistUserId = session?.uid || (userIdFromCookie ? parseInt(userIdFromCookie, 10) : null);

    if (!receptionistUserId || Number.isNaN(receptionistUserId)) {
      const fallbackRec = await prisma.user.findFirst({
        where: { role: 'RECEPTIONIST', status: 'Hoạt động' },
        select: { id: true },
      });
      receptionistUserId = fallbackRec?.id ?? null;
    }

    const recentNotifications = receptionistUserId
      ? await prisma.notification.findMany({
          where: { userId: receptionistUserId },
          orderBy: { createdAt: 'desc' },
          take: 6,
          select: {
            id: true,
            title: true,
            message: true,
            type: true,
            link: true,
            isRead: true,
            createdAt: true,
          },
        })
      : [];

    return {
      success: true,
      data: {
        stats: {
          total: totalAppointments,
          checkedIn: checkedInCount,
          waiting: waitingCount,
          examining: examiningCount,
          completed: completedCount,
          pendingCheckIn: pendingCheckInCount,
          cancelled: cancelledCount
        },
        appointments: todayAppointments,
        queue: currentQueue,
        activeRooms: activeRooms,
        notifications: recentNotifications,
        currentDate: today
      }
    };
  } catch (error) {
    console.error("Error fetching dashboard data:", error);
    return { success: false, error: "Lỗi hệ thống khi tải dữ liệu." };
  }
}
