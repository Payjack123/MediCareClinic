'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';
import {
  formatFollowUpDateDisplay,
  syncUpcomingFollowUpNotifications,
} from '@/lib/follow-up-notifications';
import { vietnamDateTime } from '@/lib/booking-utils';
import { doesLabTestBelongToDoctor } from '@/lib/clinical-guard';
import { isExaminingStatus } from '@/lib/queue-rules';

export type DoctorNotificationItem = {
  id: number;
  title: string;
  message: string;
  isRead: boolean;
  type: string;
  link: string | null;
  createdAt: string;
};

export type DoctorTodayVisitOverviewItem = {
  id: number;
  appointmentCode: string;
  patientId: number;
  patientName: string;
  patientCode: string;
  bookingTime: string;
  status: string;
  isExamining: boolean;
  isCheckedIn: boolean;
  hasExamination: boolean;
  link: string;
};

export type DoctorPendingLabOverviewItem = {
  id: number;
  testCode: string;
  patientName: string;
  patientCode: string;
  testName: string;
  dateOnly: string;
  statusLabel: string;
  link: string;
};

export type DoctorDraftPrescriptionOverviewItem = {
  id: number;
  code: string;
  patientName: string;
  patientCode: string;
  diagnosis: string;
  itemCount: number;
  dateOnly: string;
  link: string;
};

export type DoctorUpcomingFollowUpItem = {
  key: string;
  source: 'examination' | 'prescription';
  sourceId: number;
  patientId: number;
  patientName: string;
  patientCode: string;
  phone: string;
  followUpDate: string;
  followUpIso: string;
  followUpTime: string | null;
  followUpReason: string | null;
  link: string;
};

export type DoctorDeskOverview = {
  todayVisits: DoctorTodayVisitOverviewItem[];
  examiningCount: number;
  checkedInCount: number;
  pendingLabResults: DoctorPendingLabOverviewItem[];
  draftPrescriptions: DoctorDraftPrescriptionOverviewItem[];
  upcomingFollowUps: DoctorUpcomingFollowUpItem[];
};

const HIDDEN_LAB_STATUSES = new Set(['draft', 'cancelled', 'evaluated']);

export async function getDoctorNotificationsPageData(): Promise<{
  success: boolean;
  message?: string;
  data?: {
    doctor: { name: string; specialty: string | null; avatar: string | null };
    notifications: DoctorNotificationItem[];
    upcomingFollowUps: DoctorUpcomingFollowUpItem[];
    overview: DoctorDeskOverview;
    unreadCount: number;
  };
}> {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) {
      return { success: false, message: 'Chưa đăng nhập' };
    }

    const doctorId = parseInt(userIdStr, 10);
    if (!Number.isSafeInteger(doctorId) || doctorId <= 0) {
      return { success: false, message: 'Phiên đăng nhập không hợp lệ' };
    }

    try {
      await Promise.all([
        syncOverdueAppointmentsAndNotify({ doctorId }),
        syncUpcomingFollowUpNotifications({ doctorId }),
      ]);
    } catch (syncError) {
      console.error('Lỗi đồng bộ thông báo bác sĩ:', syncError);
    }

    const todayIso = vietnamDateTime().date;
    const [yyyy, mm, dd] = todayIso.split('-');
    const todayVn = `${dd}/${mm}/${yyyy}`;

    const [
      doctorUser,
      rawNotifications,
      examsWithFollowUp,
      prescriptionsWithFollowUp,
      rawTodayAppointments,
      rawLabTests,
      rawDraftPrescriptions,
    ] = await Promise.all([
      prisma.user.findUnique({
        where: { id: doctorId },
        select: {
          fullName: true,
          avatar: true,
          doctorProfile: {
            select: {
              specialty: { select: { name: true } },
              department: { select: { name: true } },
            },
          },
        },
      }),
      prisma.notification.findMany({
        where: { userId: doctorId },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      prisma.examination.findMany({
        where: {
          doctorId,
          followUpDate: { not: null },
        },
        select: {
          id: true,
          patientId: true,
          followUpDate: true,
          followUpTime: true,
          followUpReason: true,
          patient: {
            select: {
              fullName: true,
              phone: true,
              patientProfile: { select: { patientCode: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
      prisma.prescription.findMany({
        where: {
          doctorId,
          followUpDate: { not: null },
          status: { notIn: ['Nháp', 'Đã hủy'] },
        },
        select: {
          id: true,
          patientId: true,
          followUpDate: true,
          patient: {
            select: {
              fullName: true,
              phone: true,
              patientProfile: { select: { patientCode: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
      prisma.appointment?.findMany
        ? prisma.appointment.findMany({
            where: {
              doctorId,
              OR: [
                {
                  bookingDate: { in: [todayIso, todayVn] },
                  status: {
                    in: [
                      'ĐANG KHÁM',
                      'Đang khám',
                      'ĐÃ CẤP SỐ',
                      'ĐÃ XÁC NHẬN',
                      'CHỜ XÁC NHẬN',
                      'Chờ xác nhận',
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
              examination: { select: { id: true } },
            },
            orderBy: { bookingTime: 'asc' },
            take: 30,
          })
        : Promise.resolve([]),
      prisma.labTest?.findMany
        ? prisma.labTest.findMany({
            where: {
              statusType: { notIn: ['draft', 'cancelled', 'evaluated'] },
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
            orderBy: { date: 'desc' },
            take: 40,
          })
        : Promise.resolve([]),
      prisma.prescription?.findMany
        ? prisma.prescription.findMany({
            where: {
              doctorId,
              status: 'Nháp',
            },
            include: {
              patient: {
                select: {
                  id: true,
                  fullName: true,
                  patientProfile: { select: { patientCode: true } },
                },
              },
              items: { select: { id: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 20,
          })
        : Promise.resolve([]),
    ]);

    const doctorFullName = doctorUser?.fullName || 'Bác sĩ';

    // 1. Lịch khám hôm nay của bác sĩ
    const todayVisits: DoctorTodayVisitOverviewItem[] = rawTodayAppointments
      .map((apt) => {
        const examining = isExaminingStatus(apt.status);
        const checkedIn = examining || apt.status === 'ĐÃ CẤP SỐ' || apt.status === 'ĐÃ XÁC NHẬN';
        const hasExamination = Boolean(apt.examination);
        const patientCode =
          apt.patient?.patientProfile?.patientCode ||
          `BN${apt.patientId.toString().padStart(4, '0')}`;
        const status = examining
          ? 'Đang khám'
          : checkedIn
            ? 'Đã check-in'
            : 'Chờ check-in';
        const link =
          checkedIn && !hasExamination
            ? `/doctor/records/create?patientId=${apt.patientId}&appointmentId=${apt.id}`
            : '/doctor/today-appointments';
        return {
          id: apt.id,
          appointmentCode: apt.appointmentCode || `LH-${apt.id}`,
          patientId: apt.patientId,
          patientName: apt.patient?.fullName || 'Bệnh nhân',
          patientCode,
          bookingTime: apt.bookingTime,
          status,
          isExamining: examining,
          isCheckedIn: checkedIn,
          hasExamination,
          link,
        };
      })
      .sort((a, b) => {
        const rank = (item: DoctorTodayVisitOverviewItem) =>
          item.isExamining ? 0 : item.isCheckedIn ? 1 : 2;
        const diff = rank(a) - rank(b);
        return diff !== 0 ? diff : a.bookingTime.localeCompare(b.bookingTime);
      });

    const examiningCount = todayVisits.filter((v) => v.isExamining).length;
    const checkedInCount = todayVisits.filter((v) => !v.isExamining && v.isCheckedIn).length;

    // 2. Kết quả XN chờ bác sĩ đánh giá
    const pendingLabResults: DoctorPendingLabOverviewItem[] = rawLabTests
      .filter((lab) => {
        const rawStatus = (lab.statusType || '').trim().toLowerCase();
        if (HIDDEN_LAB_STATUSES.has(rawStatus)) return false;
        return doesLabTestBelongToDoctor(lab, doctorId, doctorFullName);
      })
      .slice(0, 20)
      .map((lab) => ({
        id: lab.id,
        testCode: lab.testCode || `XNCD-${lab.id.toString().padStart(4, '0')}`,
        patientName: lab.patient?.fullName || 'Bệnh nhân',
        patientCode:
          lab.patient?.patientProfile?.patientCode ||
          `BN${lab.patientId.toString().padStart(4, '0')}`,
        testName: lab.testName || 'Xét nghiệm',
        dateOnly: new Date(lab.date).toLocaleDateString('vi-VN'),
        statusLabel: 'Có kết quả',
        link: `/doctor/test-results?id=${lab.id}`,
      }));

    // 3. Đơn thuốc bản nháp đang chờ phát hành
    const draftPrescriptions: DoctorDraftPrescriptionOverviewItem[] = rawDraftPrescriptions.map(
      (rx) => {
        const d = rx.createdAt ? new Date(rx.createdAt) : new Date();
        const dateOnly = Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('vi-VN');
        return {
          id: rx.id,
          code: rx.code || `DT-${rx.id}`,
          patientName: rx.patient?.fullName || 'Bệnh nhân',
          patientCode:
            rx.patient?.patientProfile?.patientCode ||
            `BN${rx.patientId.toString().padStart(4, '0')}`,
          diagnosis: rx.diagnosis || 'Chưa nhập chẩn đoán',
          itemCount: rx.items?.length || 0,
          dateOnly,
          link: `/doctor/prescriptions/${rx.id}`,
        };
      }
    );

    // 4. Lịch tái khám sắp tới
    const followUpMap = new Map<string, DoctorUpcomingFollowUpItem>();

    for (const exam of examsWithFollowUp) {
      const parsed = formatFollowUpDateDisplay(exam.followUpDate);
      if (!parsed?.iso || parsed.iso < todayIso) continue;
      const dedupeKey = `${exam.patientId}|${parsed.iso}`;
      if (!followUpMap.has(dedupeKey)) {
        followUpMap.set(dedupeKey, {
          key: `exam-${exam.id}`,
          source: 'examination',
          sourceId: exam.id,
          patientId: exam.patientId,
          patientName: exam.patient?.fullName || 'Bệnh nhân',
          patientCode:
            exam.patient?.patientProfile?.patientCode ||
            `BN${exam.patientId.toString().padStart(4, '0')}`,
          phone: exam.patient?.phone || 'Chưa cập nhật',
          followUpDate: parsed.display,
          followUpIso: parsed.iso,
          followUpTime: exam.followUpTime?.trim() || null,
          followUpReason: exam.followUpReason?.trim() || null,
          link: `/doctor/records/detail?id=${exam.id}`,
        });
      }
    }

    for (const rx of prescriptionsWithFollowUp) {
      const parsed = formatFollowUpDateDisplay(rx.followUpDate);
      if (!parsed?.iso || parsed.iso < todayIso) continue;
      const dedupeKey = `${rx.patientId}|${parsed.iso}`;
      if (!followUpMap.has(dedupeKey)) {
        followUpMap.set(dedupeKey, {
          key: `rx-${rx.id}`,
          source: 'prescription',
          sourceId: rx.id,
          patientId: rx.patientId,
          patientName: rx.patient?.fullName || 'Bệnh nhân',
          patientCode:
            rx.patient?.patientProfile?.patientCode ||
            `BN${rx.patientId.toString().padStart(4, '0')}`,
          phone: rx.patient?.phone || 'Chưa cập nhật',
          followUpDate: parsed.display,
          followUpIso: parsed.iso,
          followUpTime: null,
          followUpReason: null,
          link: `/doctor/prescriptions/${rx.id}`,
        });
      }
    }

    const upcomingFollowUps = Array.from(followUpMap.values()).sort((a, b) =>
      a.followUpIso.localeCompare(b.followUpIso)
    );

    const notifications: DoctorNotificationItem[] = rawNotifications.map((n) => ({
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
        doctor: {
          name: doctorFullName,
          specialty:
            doctorUser?.doctorProfile?.specialty?.name ||
            doctorUser?.doctorProfile?.department?.name ||
            null,
          avatar: doctorUser?.avatar || null,
        },
        notifications,
        upcomingFollowUps,
        overview: {
          todayVisits,
          examiningCount,
          checkedInCount,
          pendingLabResults,
          draftPrescriptions,
          upcomingFollowUps,
        },
        unreadCount: notifications.filter((n) => !n.isRead).length,
      },
    };
  } catch (error) {
    console.error('Lỗi tải trang thông báo bác sĩ:', error);
    return { success: false, message: 'Không thể tải danh sách thông báo.' };
  }
}
