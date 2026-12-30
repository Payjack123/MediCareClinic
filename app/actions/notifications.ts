'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';
import { syncUpcomingFollowUpNotifications } from '@/lib/follow-up-notifications';
import { syncPendingBhytNotificationsForReceptionist } from '@/lib/bhyt-notifications';

// Lấy tối đa 30 thông báo mới nhất của người dùng hiện tại
export async function getMyNotifications() {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false, data: [] };

    const userId = parseInt(userIdStr, 10);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return { success: false, data: [] };
    }

    const userRole = (cookieStore.get('user_role')?.value || '').toLowerCase();
    try {
      if (userRole === 'patient') {
        const familyLinks = await prisma.familyMember.findMany({
          where: { userId },
          select: { patientId: true },
        });
        const scopedPatientIds = [userId, ...familyLinks.map((m) => m.patientId)];
        await Promise.all([
          syncOverdueAppointmentsAndNotify({ patientIds: scopedPatientIds }),
          syncUpcomingFollowUpNotifications({ patientIds: [userId] }),
        ]);
      } else if (userRole === 'doctor') {
        await Promise.all([
          syncOverdueAppointmentsAndNotify({ doctorId: userId }),
          syncUpcomingFollowUpNotifications({ doctorId: userId }),
        ]);
      } else if (userRole === 'receptionist') {
        await Promise.all([
          syncOverdueAppointmentsAndNotify(),
          syncPendingBhytNotificationsForReceptionist({ receptionistId: userId }),
        ]);
      } else if (userRole === 'admin') {
        await syncOverdueAppointmentsAndNotify();
      }
    } catch (syncError) {
      console.error('Error syncing overdue/follow-up notifications during fetch:', syncError);
    }

    const notifications = await prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

    return { success: true, data: notifications };
  } catch (error) {
    console.error('Error fetching notifications:', error);
    return { success: false, data: [] };
  }
}

// Đếm nhanh số thông báo chưa đọc của người dùng hiện tại (dùng cho badge ở Sidebar)
export async function getMyUnreadNotificationCount() {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false, count: 0 };

    const userId = parseInt(userIdStr, 10);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return { success: false, count: 0 };
    }

    const count = await prisma.notification.count({
      where: { userId, isRead: false },
    });

    return { success: true, count };
  } catch (error) {
    console.error('Error counting unread notifications:', error);
    return { success: false, count: 0 };
  }
}

// Đánh dấu đã đọc một thông báo (chỉ áp dụng cho chủ sở hữu)
export async function markNotificationAsRead(id: number) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false };

    const userId = parseInt(userIdStr, 10);
    if (!Number.isSafeInteger(userId) || userId <= 0) return { success: false };

    await prisma.notification.updateMany({
      where: { id, userId },
      data: { isRead: true },
    });
    return { success: true };
  } catch (error) {
    console.error('Error marking notification as read:', error);
    return { success: false };
  }
}

// Đánh dấu đã đọc toàn bộ thông báo của người dùng hiện tại
export async function markAllNotificationsAsRead() {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false };

    const userId = parseInt(userIdStr, 10);
    if (!Number.isSafeInteger(userId) || userId <= 0) return { success: false };

    await prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
    return { success: true };
  } catch (error) {
    console.error('Error marking all notifications as read:', error);
    return { success: false };
  }
}

// Tạo mới một thông báo (tùy chọn đường dẫn điều hướng khi bấm vào)
export async function createNotification(
  userId: number,
  title: string,
  message: string,
  type: string = 'INFO',
  link?: string
) {
  try {
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return { success: false };
    }
    await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type,
        link: link || null,
      },
    });
    return { success: true };
  } catch (error) {
    console.error('Error creating notification:', error);
    return { success: false };
  }
}
