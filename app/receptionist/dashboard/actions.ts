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

    // Xác định lễ tân hiện tại trước khi truy vấn DB để chạy song song lịch hẹn + thông báo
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

    const [todayAppointments, recentNotifications] = await Promise.all([
      prisma.appointment.findMany({
        where: { bookingDate: today },
        include: {
          patient: {
            select: { fullName: true, patientProfile: true, phone: true }
          },
          doctor: {
            select: { fullName: true }
          }
        },
        orderBy: { bookingTime: 'asc' }
      }),
      receptionistUserId
        ? prisma.notification.findMany({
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
        : Promise.resolve([]),
    ]);

    // 1. Tính toán thống kê, hàng đợi hiện tại và phòng đang hoạt động trong 1 lượt duyệt
    const totalAppointments = todayAppointments.length;
    let checkedInCount = 0;
    let waitingCount = 0;
    let examiningCount = 0;
    let completedCount = 0;
    let pendingCheckInCount = 0;
    let cancelledCount = 0;
    const currentQueue: typeof todayAppointments = [];
    const activeRoomsMap = new Map();

    for (const app of todayAppointments) {
      const status = app.status;
      if (status === 'ĐÃ XÁC NHẬN' || status === 'ĐÃ CẤP SỐ' || status === 'ĐANG KHÁM' || status === 'HOÀN THÀNH') {
        checkedInCount++;
      }
      if (status === 'ĐÃ XÁC NHẬN' || status === 'ĐÃ CẤP SỐ') {
        waitingCount++;
      } else if (status === 'ĐANG KHÁM') {
        examiningCount++;
      } else if (status === 'HOÀN THÀNH') {
        completedCount++;
      } else if (status === 'CHỜ XÁC NHẬN') {
        pendingCheckInCount++;
      } else if (status === 'ĐÃ HỦY' || status === 'QUÁ HẠN' || status === 'Quá hạn') {
        cancelledCount++;
      }

      if (status === 'ĐÃ XÁC NHẬN' || status === 'ĐÃ CẤP SỐ' || status === 'ĐANG KHÁM' || status === 'CHỜ XÁC NHẬN') {
        currentQueue.push(app);
      }

      if (status === 'ĐANG KHÁM' || status === 'ĐÃ CẤP SỐ' || status === 'ĐÃ XÁC NHẬN') {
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
        if (status === 'ĐANG KHÁM') {
          roomData.currentlyExamining = {
            patientName: app.patient.fullName,
            patientCode: app.patient.patientProfile?.patientCode,
            time: app.bookingTime
          };
        } else {
          roomData.waitingCount += 1;
        }
      }
    }

    const activeRooms = Array.from(activeRoomsMap.values());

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
