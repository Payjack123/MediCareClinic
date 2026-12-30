import prisma from '@/lib/prisma';
import { createNotification } from '@/app/actions/notifications';
import { normalizeBookingDate, vietnamDateTime } from '@/lib/booking-utils';

export function formatBookingDateContext(bookingDate: string) {
  const iso = normalizeBookingDate(bookingDate);
  const displayDate = iso ? iso.split('-').reverse().join('/') : bookingDate;
  const todayIso = vietnamDateTime().date;
  const tomorrowBase = new Date(`${todayIso}T00:00:00+07:00`);
  tomorrowBase.setUTCDate(tomorrowBase.getUTCDate() + 1);
  const tomorrowIso = vietnamDateTime(tomorrowBase).date;

  if (iso === todayIso) {
    return {
      bucket: 'today' as const,
      displayDate,
      relativeLabel: 'hôm nay',
      doctorTitle: 'Bệnh nhân đặt lịch khám hôm nay',
      doctorLink: '/doctor/today-appointments',
    };
  }

  if (iso === tomorrowIso) {
    return {
      bucket: 'tomorrow' as const,
      displayDate,
      relativeLabel: 'ngày mai',
      doctorTitle: 'Bệnh nhân đặt lịch khám ngày mai',
      doctorLink: '/doctor/my-appointments',
    };
  }

  return {
    bucket: 'other' as const,
    displayDate,
    relativeLabel: `ngày ${displayDate}`,
    doctorTitle: `Bệnh nhân đặt lịch khám ngày ${displayDate}`,
    doctorLink: '/doctor/my-appointments',
  };
}

export async function notifyDoctorOfNewBooking(params: {
  doctorId: number;
  patientName: string;
  bookingDate: string;
  bookingTime: string;
  appointmentCode?: string | null;
  reason?: string | null;
  room?: string | null;
}) {
  if (!Number.isSafeInteger(params.doctorId) || params.doctorId <= 0) return;

  const ctx = formatBookingDateContext(params.bookingDate);

  if (params.appointmentCode) {
    const existing = await prisma.notification.findFirst({
      where: {
        userId: params.doctorId,
        type: 'APPOINTMENT',
        message: { contains: params.appointmentCode },
      },
      select: { id: true },
    });
    if (existing) return;
  }

  const parts = [
    `Bệnh nhân ${params.patientName} vừa đặt lịch khám ${ctx.relativeLabel} (${ctx.displayDate} lúc ${params.bookingTime}).`,
    params.appointmentCode ? `Mã lịch hẹn: ${params.appointmentCode}.` : '',
    params.reason ? `Lý do: ${params.reason}.` : '',
    params.room ? `${params.room}` : '',
  ].filter(Boolean);

  await createNotification(
    params.doctorId,
    ctx.doctorTitle,
    parts.join(' '),
    'APPOINTMENT',
    ctx.doctorLink
  );
}

export async function notifyReceptionistsOfPaymentRequest(params: {
  patientName: string;
  patientCode?: string | null;
  invoiceCode: string;
  finalAmount: number;
  paymentMethod: string;
  db?: typeof prisma;
}) {
  const db = params.db ?? prisma;
  const receptionists = await db.user.findMany({
    where: {
      role: 'RECEPTIONIST',
      status: 'Hoạt động',
    },
    select: { id: true },
  });

  if (receptionists.length === 0) return { notifiedCount: 0 };

  const isBankTransfer = params.paymentMethod.toLowerCase().includes('chuyển khoản');
  const title = isBankTransfer
    ? 'Bệnh nhân muốn chuyển tiền — Vui lòng xác nhận'
    : 'Bệnh nhân đăng ký thanh toán tại quầy — Vui lòng xác nhận';
  const codeText = params.patientCode ? ` (${params.patientCode})` : '';
  const amountText = params.finalAmount.toLocaleString('vi-VN');
  const message = isBankTransfer
    ? `Bệnh nhân ${params.patientName}${codeText} muốn chuyển tiền thanh toán ${amountText} ₫ cho hóa đơn ${params.invoiceCode}. Vui lòng kiểm tra tài khoản / đối chiếu tại quầy lễ tân rồi mới bấm xác nhận thanh toán.`
    : `Bệnh nhân ${params.patientName}${codeText} muốn thanh toán tại quầy (${amountText} ₫) cho hóa đơn ${params.invoiceCode}. Vui lòng đợi bệnh nhân đến quầy và chỉ xác nhận sau khi đã nhận đủ tiền.`;
  const link = `/receptionist/fee/${encodeURIComponent(params.invoiceCode)}`;

  const recIds = receptionists.map((rec) => rec.id);
  const existingUnread = await db.notification.findMany({
    where: {
      userId: { in: recIds },
      type: 'PAYMENT',
      isRead: false,
      link,
    },
    select: { id: true, userId: true },
  });
  const unreadByUserId = new Map(existingUnread.map((n) => [n.userId, n.id]));

  const toUpdateIds: number[] = [];
  const toCreateData: Array<{
    userId: number;
    title: string;
    message: string;
    type: string;
    link: string;
  }> = [];

  for (const rec of receptionists) {
    const existingId = unreadByUserId.get(rec.id);
    if (existingId) {
      toUpdateIds.push(existingId);
    } else {
      toCreateData.push({
        userId: rec.id,
        title,
        message,
        type: 'PAYMENT',
        link,
      });
    }
  }

  if (toUpdateIds.length > 0 && db.notification.updateMany) {
    await db.notification.updateMany({
      where: { id: { in: toUpdateIds } },
      data: { title, message, createdAt: new Date() },
    });
  }

  if (toCreateData.length > 0) {
    if (db.notification.createMany) {
      await db.notification.createMany({ data: toCreateData });
    } else {
      for (const row of toCreateData) {
        await db.notification.create({ data: row });
      }
    }
  }

  return { notifiedCount: receptionists.length, title, message, link };
}

export async function markReceptionistPaymentNotificationsRead(
  invoiceCode: string,
  db: typeof prisma = prisma
) {
  if (!invoiceCode || !db.notification?.updateMany) return;
  const link = `/receptionist/fee/${encodeURIComponent(invoiceCode)}`;
  try {
    const receptionists = await db.user.findMany({
      where: { role: 'RECEPTIONIST' },
      select: { id: true },
    });
    if (receptionists.length === 0) return;

    await db.notification.updateMany({
      where: {
        userId: { in: receptionists.map((r) => r.id) },
        type: 'PAYMENT',
        isRead: false,
        OR: [{ link }, { message: { contains: invoiceCode } }],
      },
      data: { isRead: true },
    });
  } catch (error) {
    console.error('Lỗi cập nhật trạng thái thông báo thanh toán lễ tân:', error);
  }
}

export async function notifyReceptionistsOfPatientPayment(params: {
  patientName: string;
  patientCode?: string | null;
  invoiceCode: string;
  paymentRef: string;
  finalAmount: number;
  paymentMethod: string;
}) {
  const receptionists = await prisma.user.findMany({
    where: {
      role: 'RECEPTIONIST',
      status: 'Hoạt động',
    },
    select: { id: true },
  });

  if (receptionists.length === 0) return;

  const isBankTransfer = params.paymentMethod.toLowerCase().includes('chuyển khoản');
  const title = isBankTransfer
    ? 'Bệnh nhân đã chuyển tiền viện phí'
    : 'Bệnh nhân đã thanh toán viện phí';
  const actionLabel = isBankTransfer ? 'chuyển khoản thanh toán' : 'thanh toán';
  const codeText = params.patientCode ? ` (${params.patientCode})` : '';
  const amountText = params.finalAmount.toLocaleString('vi-VN');
  const message = `Bệnh nhân ${params.patientName}${codeText} đã ${actionLabel} ${amountText} ₫ cho hóa đơn ${params.invoiceCode} (Mã biên lai: ${params.paymentRef}).`;

  await Promise.all(
    receptionists.map(async (rec) => {
      const existing = await prisma.notification.findFirst({
        where: {
          userId: rec.id,
          type: 'PAYMENT',
          message: { contains: params.invoiceCode },
        },
        select: { id: true },
      });
      if (existing) return;

      await createNotification(
        rec.id,
        title,
        message,
        'PAYMENT',
        '/receptionist/invoices'
      );
    })
  );
}
