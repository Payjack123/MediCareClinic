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
