'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';
import {
  syncPendingBhytNotificationsForReceptionist,
  type PendingBhytRequestItem,
} from '@/lib/bhyt-notifications';
import {
  BILLABLE_APPOINTMENT_STATUSES,
  UNPAID_INVOICE_STATUSES,
} from '@/lib/billing';
import { vietnamDateTime } from '@/lib/booking-utils';
import { isExaminingStatus } from '@/lib/queue-rules';
import { evaluateInvoiceDueStatus } from '@/lib/invoice-due';

export type ReceptionistNotificationItem = {
  id: number;
  title: string;
  message: string;
  isRead: boolean;
  type: string;
  link: string | null;
  createdAt: string;
};

export type PendingCheckInOverviewItem = {
  id: number;
  appointmentCode: string;
  patientName: string;
  patientCode: string;
  bookingTime: string;
  doctorName: string;
  specialty: string;
  link: string;
};

export type QueueOverviewItem = {
  id: number;
  queueNumber: string;
  patientName: string;
  patientCode: string;
  doctorName: string;
  room: string;
  status: string;
  isExamining: boolean;
  link: string;
};

export type PendingInvoiceOverviewItem = {
  id: number;
  invoiceCode: string;
  patientName: string;
  patientCode: string;
  finalAmount: number;
  status: string;
  isAwaitingConfirmation: boolean;
  requestedPaymentMethod: string | null;
  isOverdue: boolean;
  link: string;
};

export type ReceptionistDeskOverview = {
  pendingCheckIns: PendingCheckInOverviewItem[];
  queueItems: QueueOverviewItem[];
  waitingQueueCount: number;
  examiningCount: number;
  pendingBhytRequests: PendingBhytRequestItem[];
  pendingInvoices: PendingInvoiceOverviewItem[];
  awaitingConfirmCount: number;
  overdueInvoiceCount: number;
  totalPendingAmount: number;
};

export async function getReceptionistNotificationsPageData(): Promise<{
  success: boolean;
  message?: string;
  data?: {
    notifications: ReceptionistNotificationItem[];
    pendingBhytRequests: PendingBhytRequestItem[];
    overview: ReceptionistDeskOverview;
    unreadCount: number;
  };
}> {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) {
      return { success: false, message: 'Chưa đăng nhập' };
    }

    const userId = parseInt(userIdStr, 10);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return { success: false, message: 'Phiên đăng nhập không hợp lệ' };
    }

    let pendingBhytRequests: PendingBhytRequestItem[] = [];
    try {
      const [, bhytSync] = await Promise.all([
        syncOverdueAppointmentsAndNotify(),
        syncPendingBhytNotificationsForReceptionist({ receptionistId: userId }),
      ]);
      pendingBhytRequests = bhytSync.pendingRequests;
    } catch (syncError) {
      console.error('Lỗi đồng bộ thông báo lễ tân:', syncError);
    }

    const todayIso = vietnamDateTime().date;
    const [yyyy, mm, dd] = todayIso.split('-');
    const todayVn = `${dd}/${mm}/${yyyy}`;

    const [rawNotifications, todayAppointments, rawPendingInvoices] = await Promise.all([
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      prisma.appointment?.findMany
        ? prisma.appointment.findMany({
            where: {
              OR: [
                {
                  bookingDate: { in: [todayIso, todayVn] },
                  status: {
                    in: [
                      'CHỜ XÁC NHẬN',
                      'Chờ xác nhận',
                      'ĐÃ XÁC NHẬN',
                      'ĐÃ CẤP SỐ',
                      'ĐANG KHÁM',
                      'Đang khám',
                    ],
                  },
                },
                {
                  status: { in: ['ĐANG KHÁM', 'Đang khám'] },
                },
              ],
            },
            include: {
              patient: {
                select: {
                  id: true,
                  fullName: true,
                  patientProfile: { select: { patientCode: true } },
                },
              },
              doctor: {
                select: { fullName: true },
              },
            },
            orderBy: { bookingTime: 'asc' },
            take: 40,
          })
        : Promise.resolve([]),
      prisma.invoice?.findMany
        ? prisma.invoice.findMany({
            where: {
              status: { in: [...UNPAID_INVOICE_STATUSES] },
              OR: [
                { appointmentId: null },
                { appointment: { status: { in: [...BILLABLE_APPOINTMENT_STATUSES] } } },
              ],
            },
            include: {
              patient: {
                select: {
                  id: true,
                  fullName: true,
                  patientProfile: { select: { patientCode: true } },
                },
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 25,
          })
        : Promise.resolve([]),
    ]);

    const pendingCheckIns: PendingCheckInOverviewItem[] = [];
    const queueItems: QueueOverviewItem[] = [];

    for (const apt of todayAppointments) {
      const patientCode =
        apt.patient?.patientProfile?.patientCode ||
        `BN${apt.patientId.toString().padStart(4, '0')}`;
      const patientName = apt.patient?.fullName || 'Bệnh nhân';
      const doctorName = (apt.doctor?.fullName || 'Bác sĩ').replace(/^BS\.?\s*/i, '').trim();

      if (apt.status === 'CHỜ XÁC NHẬN' || apt.status === 'Chờ xác nhận') {
        pendingCheckIns.push({
          id: apt.id,
          appointmentCode: apt.appointmentCode || `LH-${apt.id}`,
          patientName,
          patientCode,
          bookingTime: apt.bookingTime,
          doctorName,
          specialty: apt.specialty || 'Khám bệnh',
          link: '/receptionist/check-in',
        });
      } else {
        const examining = isExaminingStatus(apt.status);
        queueItems.push({
          id: apt.id,
          queueNumber: apt.queueNumber || (apt.status === 'ĐÃ XÁC NHẬN' ? 'Chưa cấp số' : 'STT'),
          patientName,
          patientCode,
          doctorName,
          room: apt.room || apt.specialty || 'Phòng khám',
          status: examining
            ? 'Đang khám'
            : apt.status === 'ĐÃ CẤP SỐ'
              ? 'Đang chờ gọi'
              : 'Chờ cấp số',
          isExamining: examining,
          link: apt.status === 'ĐÃ XÁC NHẬN' ? '/receptionist/tickets' : '/receptionist/queue',
        });
      }
    }

    queueItems.sort((a, b) => Number(b.isExamining) - Number(a.isExamining));

    const pendingInvoices: PendingInvoiceOverviewItem[] = rawPendingInvoices.map((inv) => {
      const due = evaluateInvoiceDueStatus(inv.createdAt, inv.status);
      const isOverdue = due.isOverdue || inv.status === 'Quá hạn';
      const isAwaitingConfirmation = due.isAwaitingConfirmation;
      const patientCode =
        inv.patient?.patientProfile?.patientCode ||
        `BN${inv.patientId.toString().padStart(4, '0')}`;
      return {
        id: inv.id,
        invoiceCode: inv.invoiceCode,
        patientName: inv.patient?.fullName || 'Bệnh nhân',
        patientCode,
        finalAmount: inv.finalAmount,
        status: isAwaitingConfirmation ? due.effectiveStatus : isOverdue ? 'Quá hạn' : inv.status,
        isAwaitingConfirmation,
        requestedPaymentMethod: isAwaitingConfirmation ? (inv.paymentMethod || 'Tiền mặt') : null,
        isOverdue,
        link: `/receptionist/fee/${encodeURIComponent(inv.invoiceCode)}`,
      };
    });

    pendingInvoices.sort(
      (a, b) =>
        Number(b.isAwaitingConfirmation) - Number(a.isAwaitingConfirmation) ||
        Number(b.isOverdue) - Number(a.isOverdue)
    );

    const examiningCount = queueItems.filter((q) => q.isExamining).length;
    const waitingQueueCount = queueItems.length - examiningCount;
    const awaitingConfirmCount = pendingInvoices.filter((inv) => inv.isAwaitingConfirmation).length;
    const overdueInvoiceCount = pendingInvoices.filter((inv) => inv.isOverdue).length;
    const totalPendingAmount = pendingInvoices.reduce((sum, inv) => sum + inv.finalAmount, 0);

    const notifications: ReceptionistNotificationItem[] = rawNotifications.map((n) => ({
      id: n.id,
      title: n.title,
      message: n.message,
      isRead: n.isRead,
      type: n.type,
      link: n.link || null,
      createdAt: n.createdAt.toISOString(),
    }));

    return {
      success: true,
      data: {
        notifications,
        pendingBhytRequests,
        overview: {
          pendingCheckIns,
          queueItems,
          waitingQueueCount,
          examiningCount,
          pendingBhytRequests,
          pendingInvoices,
          awaitingConfirmCount,
          overdueInvoiceCount,
          totalPendingAmount,
        },
        unreadCount: notifications.filter((n) => !n.isRead).length,
      },
    };
  } catch (error) {
    console.error('Lỗi tải trang thông báo lễ tân:', error);
    return { success: false, message: 'Không thể tải danh sách thông báo.' };
  }
}
