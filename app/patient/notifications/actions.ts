'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';
import {
  formatFollowUpDateDisplay,
  syncUpcomingFollowUpNotifications,
} from '@/lib/follow-up-notifications';
import {
  BILLABLE_APPOINTMENT_STATUSES,
  UNPAID_INVOICE_STATUSES,
} from '@/lib/billing';
import { normalizeBookingDate, vietnamDateTime } from '@/lib/booking-utils';
import { getInsuranceBenefit } from '@/lib/insurance-benefits';
import {
  getPatientBhytVerification,
  resolveBhytVerificationStatus,
} from '@/lib/insurance-verification';
import { evaluateInvoiceDueStatus } from '@/lib/invoice-due';

export type PatientNotificationItem = {
  id: number;
  title: string;
  message: string;
  isRead: boolean;
  type: string;
  link: string | null;
  createdAt: string;
};

export type PatientUpcomingAppointmentOverviewItem = {
  id: number;
  appointmentCode: string;
  bookingDate: string;
  bookingIso: string;
  bookingTime: string;
  doctorName: string;
  specialty: string;
  status: string;
  link: string;
};

export type UpcomingFollowUpItem = {
  key: string;
  source: 'examination' | 'prescription';
  sourceId: number;
  doctorName: string;
  specialty: string | null;
  followUpDate: string;
  followUpIso: string;
  followUpTime: string | null;
  followUpReason: string | null;
  link: string;
};

export type PatientClinicalOverviewItem = {
  key: string;
  kind: 'lab' | 'prescription';
  title: string;
  subtitle: string;
  dateOnly: string;
  createdAtIso: string;
  statusLabel: string;
  link: string;
};

export type PatientInvoiceOverviewItem = {
  id: number;
  invoiceCode: string;
  finalAmount: number;
  status: string;
  isAwaitingConfirmation: boolean;
  isOverdue: boolean;
  link: string;
};

export type PatientBhytSummary = {
  hasCard: boolean;
  cardNumber: string;
  groupLabel: string;
  coveragePercent: number | null;
  verificationStatus: 'NONE' | 'PENDING' | 'VERIFIED';
};

export type PatientHealthOverview = {
  upcomingAppointments: PatientUpcomingAppointmentOverviewItem[];
  upcomingFollowUps: UpcomingFollowUpItem[];
  recentClinicalItems: PatientClinicalOverviewItem[];
  pendingInvoices: PatientInvoiceOverviewItem[];
  overdueInvoiceCount: number;
  totalPendingAmount: number;
  bhytSummary: PatientBhytSummary;
};

export async function getPatientNotificationsPageData(): Promise<{
  success: boolean;
  message?: string;
  data?: {
    notifications: PatientNotificationItem[];
    upcomingFollowUps: UpcomingFollowUpItem[];
    overview: PatientHealthOverview;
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

    const familyLinks = await prisma.familyMember.findMany({
      where: { userId },
      select: { patientId: true },
    });
    const scopedPatientIds = [userId, ...familyLinks.map((m) => m.patientId)];

    try {
      await Promise.all([
        syncOverdueAppointmentsAndNotify({ patientIds: scopedPatientIds }),
        syncUpcomingFollowUpNotifications({ patientIds: [userId] }),
      ]);
    } catch (syncError) {
      console.error('Lỗi đồng bộ thông báo bệnh nhân:', syncError);
    }

    const todayIso = vietnamDateTime().date;

    const [
      rawNotifications,
      examsWithFollowUp,
      prescriptionsWithFollowUp,
      rawUpcomingAppointments,
      rawRecentLabs,
      rawRecentPrescriptions,
      rawPendingInvoices,
      patientProfile,
      verifyRecord,
    ] = await Promise.all([
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      prisma.examination.findMany({
        where: {
          patientId: userId,
          followUpDate: { not: null },
        },
        select: {
          id: true,
          followUpDate: true,
          followUpTime: true,
          followUpReason: true,
          doctor: {
            select: {
              fullName: true,
              doctorProfile: {
                select: {
                  specialty: { select: { name: true } },
                  department: { select: { name: true } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.prescription.findMany({
        where: {
          patientId: userId,
          followUpDate: { not: null },
          status: { notIn: ['Nháp', 'Đã hủy'] },
        },
        select: {
          id: true,
          followUpDate: true,
          doctor: {
            select: {
              fullName: true,
              doctorProfile: {
                select: {
                  specialty: { select: { name: true } },
                  department: { select: { name: true } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.appointment?.findMany
        ? prisma.appointment.findMany({
            where: {
              patientId: userId,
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
            include: {
              doctor: { select: { fullName: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 15,
          })
        : Promise.resolve([]),
      prisma.labTest?.findMany
        ? prisma.labTest.findMany({
            where: {
              patientId: userId,
              statusType: { notIn: ['draft', 'cancelled'] },
            },
            orderBy: { date: 'desc' },
            take: 6,
          })
        : Promise.resolve([]),
      prisma.prescription?.findMany
        ? prisma.prescription.findMany({
            where: {
              patientId: userId,
              status: { notIn: ['Nháp', 'Đã hủy'] },
            },
            include: {
              doctor: { select: { fullName: true } },
              items: { select: { id: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 6,
          })
        : Promise.resolve([]),
      prisma.invoice?.findMany
        ? prisma.invoice.findMany({
            where: {
              patientId: userId,
              status: { in: [...UNPAID_INVOICE_STATUSES] },
              OR: [
                { appointmentId: null },
                { appointment: { status: { in: [...BILLABLE_APPOINTMENT_STATUSES] } } },
              ],
            },
            orderBy: { createdAt: 'desc' },
            take: 15,
          })
        : Promise.resolve([]),
      prisma.patientProfile?.findUnique
        ? prisma.patientProfile.findUnique({
            where: { userId },
            select: { bhyt: true, insuranceGroup: true },
          })
        : Promise.resolve(null),
      getPatientBhytVerification(userId),
    ]);

    // 1. Lịch hẹn sắp tới
    const upcomingAppointments: PatientUpcomingAppointmentOverviewItem[] = rawUpcomingAppointments
      .map((apt) => {
        const normalizedIso = normalizeBookingDate(apt.bookingDate) || todayIso;
        const displayDate = normalizedIso.split('-').reverse().join('/');
        const doctorName = (apt.doctor?.fullName || 'Bác sĩ').replace(/^BS\.?\s*/i, '').trim();
        return {
          id: apt.id,
          appointmentCode: apt.appointmentCode || `LH-${apt.id}`,
          bookingDate: displayDate,
          bookingIso: normalizedIso,
          bookingTime: apt.bookingTime,
          doctorName,
          specialty: apt.specialty || 'Khám bệnh',
          status: apt.status,
          link: '/patient/my-appointments',
        };
      })
      .sort(
        (a, b) =>
          a.bookingIso.localeCompare(b.bookingIso) || a.bookingTime.localeCompare(b.bookingTime)
      );

    // 2. Lịch tái khám bác sĩ đã hẹn
    const followUpMap = new Map<string, UpcomingFollowUpItem>();

    for (const exam of examsWithFollowUp) {
      const parsed = formatFollowUpDateDisplay(exam.followUpDate);
      if (!parsed?.iso || parsed.iso < todayIso) continue;
      const doctorName = (exam.doctor?.fullName || 'Bác sĩ').replace(/^BS\.?\s*/i, '').trim() || 'Bác sĩ';
      const dedupeKey = `${doctorName.toLowerCase()}|${parsed.iso}`;
      if (!followUpMap.has(dedupeKey)) {
        followUpMap.set(dedupeKey, {
          key: `exam-${exam.id}`,
          source: 'examination',
          sourceId: exam.id,
          doctorName,
          specialty:
            exam.doctor?.doctorProfile?.specialty?.name ||
            exam.doctor?.doctorProfile?.department?.name ||
            null,
          followUpDate: parsed.display,
          followUpIso: parsed.iso,
          followUpTime: exam.followUpTime?.trim() || null,
          followUpReason: exam.followUpReason?.trim() || null,
          link: `/patient/medical-record/${exam.id}`,
        });
      }
    }

    for (const rx of prescriptionsWithFollowUp) {
      const parsed = formatFollowUpDateDisplay(rx.followUpDate);
      if (!parsed?.iso || parsed.iso < todayIso) continue;
      const doctorName = (rx.doctor?.fullName || 'Bác sĩ').replace(/^BS\.?\s*/i, '').trim() || 'Bác sĩ';
      const dedupeKey = `${doctorName.toLowerCase()}|${parsed.iso}`;
      if (!followUpMap.has(dedupeKey)) {
        followUpMap.set(dedupeKey, {
          key: `rx-${rx.id}`,
          source: 'prescription',
          sourceId: rx.id,
          doctorName,
          specialty:
            rx.doctor?.doctorProfile?.specialty?.name ||
            rx.doctor?.doctorProfile?.department?.name ||
            null,
          followUpDate: parsed.display,
          followUpIso: parsed.iso,
          followUpTime: null,
          followUpReason: null,
          link: `/patient/prescriptions/${rx.id}`,
        });
      }
    }

    const upcomingFollowUps = Array.from(followUpMap.values()).sort((a, b) =>
      a.followUpIso.localeCompare(b.followUpIso)
    );

    // 3. Kết quả XN & Đơn thuốc mới
    const safeDate = (value: Date | string | null | undefined) => {
      const parsed = value ? new Date(value) : new Date();
      return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    };

    const labItems: PatientClinicalOverviewItem[] = rawRecentLabs.map((lab) => {
      const d = safeDate(lab.date);
      return {
        key: `lab-${lab.id}`,
        kind: 'lab',
        title: lab.testName || 'Xét nghiệm',
        subtitle: `${lab.testCode || `XN-${lab.id}`} · BS. ${(lab.doctorName || 'Bác sĩ').replace(/^BS\.?\s*/i, '').trim()}`,
        dateOnly: d.toLocaleDateString('vi-VN'),
        createdAtIso: d.toISOString(),
        statusLabel:
          lab.statusType === 'evaluated'
            ? 'Đã có đánh giá'
            : lab.statusType === 'has_result'
              ? 'Có kết quả'
              : 'Đang xử lý',
        link: `/patient/test-results/${lab.id}`,
      };
    });

    const rxItems: PatientClinicalOverviewItem[] = rawRecentPrescriptions.map((rx) => {
      const d = safeDate(rx.createdAt);
      return {
        key: `rx-${rx.id}`,
        kind: 'prescription',
        title: `Đơn thuốc ${rx.code || `DT-${rx.id}`}`,
        subtitle: `${rx.diagnosis || 'Kê đơn điều trị'} · ${rx.items?.length || 0} loại thuốc`,
        dateOnly: d.toLocaleDateString('vi-VN'),
        createdAtIso: d.toISOString(),
        statusLabel: rx.status || 'Đã kê',
        link: `/patient/prescriptions/${rx.id}`,
      };
    });

    const recentClinicalItems = [...labItems, ...rxItems]
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso))
      .slice(0, 10);

    // 4. Viện phí chờ thanh toán & BHYT
    const pendingInvoices: PatientInvoiceOverviewItem[] = rawPendingInvoices.map((inv) => {
      const due = evaluateInvoiceDueStatus(inv.createdAt, inv.status);
      const isOverdue = due.isOverdue || inv.status === 'Quá hạn';
      const isAwaitingConfirmation = due.isAwaitingConfirmation;
      return {
        id: inv.id,
        invoiceCode: inv.invoiceCode,
        finalAmount: inv.finalAmount,
        status: isAwaitingConfirmation ? due.effectiveStatus : isOverdue ? 'Quá hạn' : inv.status,
        isAwaitingConfirmation,
        isOverdue,
        link: isAwaitingConfirmation
          ? `/patient/payments/invoices/checkout?id=${inv.invoiceCode}`
          : `/patient/payments/invoices/details?id=${inv.invoiceCode}`,
      };
    });

    const overdueInvoiceCount = pendingInvoices.filter((inv) => inv.isOverdue).length;
    const totalPendingAmount = pendingInvoices.reduce((sum, inv) => sum + inv.finalAmount, 0);

    const hasCard = Boolean(patientProfile?.bhyt?.trim());
    const benefit = getInsuranceBenefit(patientProfile?.insuranceGroup, todayIso);
    const verificationStatus = resolveBhytVerificationStatus(patientProfile, verifyRecord);
    const bhytSummary: PatientBhytSummary = {
      hasCard,
      cardNumber: patientProfile?.bhyt || '',
      groupLabel: benefit?.label || (hasCard ? 'Mức hưởng BHYT tiêu chuẩn (80%)' : ''),
      coveragePercent: hasCard ? (benefit?.coveragePercent ?? 80) : null,
      verificationStatus,
    };

    const notifications: PatientNotificationItem[] = rawNotifications.map((n) => ({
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
        upcomingFollowUps,
        overview: {
          upcomingAppointments,
          upcomingFollowUps,
          recentClinicalItems,
          pendingInvoices,
          overdueInvoiceCount,
          totalPendingAmount,
          bhytSummary,
        },
        unreadCount: notifications.filter((n) => !n.isRead).length,
      },
    };
  } catch (error) {
    console.error('Lỗi tải trang thông báo bệnh nhân:', error);
    return { success: false, message: 'Không thể tải danh sách thông báo.' };
  }
}
