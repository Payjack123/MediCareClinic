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
