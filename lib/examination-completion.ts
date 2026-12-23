import { revalidatePath } from 'next/cache';
import prisma from '@/lib/prisma';
import { createNotification } from '@/app/actions/notifications';
import { syncPatientInvoices } from '@/lib/billing';

const COMPLETABLE_STATUSES = ['ĐANG KHÁM', 'ĐÃ CẤP SỐ', 'ĐÃ XÁC NHẬN'] as const;

export interface CompleteExaminationParams {
  appointmentId?: number;
  patientId?: number;
  doctorId?: number;
  reason?: string;
}

export interface CompleteExaminationResult {
  completed: boolean;
  alreadyCompleted: boolean;
  appointmentId?: number;
  invoiceCode?: string | null;
}

export async function completeExaminationByAppointmentOrPatient(
  params: CompleteExaminationParams
): Promise<CompleteExaminationResult> {
  let appointment = null;

  if (params.appointmentId) {
    appointment = await prisma.appointment.findUnique({
      where: { id: params.appointmentId },
      include: {
        patient: { select: { id: true, fullName: true } },
        doctor: { select: { id: true, fullName: true } },
      },
    });
  } else if (params.patientId) {
    // Ưu tiên tìm lịch đang ĐANG KHÁM, sau đó mới tới ĐÃ CẤP SỐ / ĐÃ XÁC NHẬN
    const candidates = await prisma.appointment.findMany({
      where: {
        patientId: params.patientId,
        ...(params.doctorId ? { doctorId: params.doctorId } : {}),
        status: { in: [...COMPLETABLE_STATUSES] },
      },
      include: {
        patient: { select: { id: true, fullName: true } },
        doctor: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    appointment =
      candidates.find((a) => a.status === 'ĐANG KHÁM') ??
      candidates.find((a) => a.status === 'ĐÃ CẤP SỐ') ??
      candidates.find((a) => a.status === 'ĐÃ XÁC NHẬN') ??
      null;
  }

  if (!appointment) {
    return { completed: false, alreadyCompleted: false };
  }

  if (appointment.status === 'HOÀN THÀNH') {
    return {
      completed: false,
      alreadyCompleted: true,
      appointmentId: appointment.id,
    };
  }

  if (!COMPLETABLE_STATUSES.includes(appointment.status as (typeof COMPLETABLE_STATUSES)[number])) {
    return {
      completed: false,
      alreadyCompleted: false,
      appointmentId: appointment.id,
    };
  }

  // 1. Chuyển trạng thái lịch hẹn sang HOÀN THÀNH
  await prisma.appointment.update({
    where: { id: appointment.id },
    data: {
      status: 'HOÀN THÀNH',
      ...(params.reason !== undefined ? { reason: params.reason } : {}),
    },
  });

  // 2. Đồng bộ tổng hóa đơn (phí khám + xét nghiệm + thuốc - BHYT)
  const syncedInvoice = await syncPatientInvoices(appointment.patientId);

  const doctorName = (appointment.doctor?.fullName || 'Bác sĩ')
    .replace(/^BS\.?\s*/i, '')
    .trim();
  const patientName = appointment.patient?.fullName || 'Bệnh nhân';
  const codeLabel = appointment.appointmentCode || `#${appointment.id}`;
  const queueLabel = appointment.queueNumber ? ` (STT ${appointment.queueNumber})` : '';
  const invoiceNote = syncedInvoice?.invoiceCode
    ? ` Hóa đơn ${syncedInvoice.invoiceCode} đã sẵn sàng tại quầy thu phí.`
    : '';

  // 3. Thông báo cho toàn bộ Lễ tân đang hoạt động
  const receptionists = await prisma.user.findMany({
    where: {
      role: 'RECEPTIONIST',
      status: 'Hoạt động',
    },
    select: { id: true },
  });

  await Promise.all(
    receptionists.map((rec) =>
      createNotification(
        rec.id,
        'Bác sĩ đã hoàn tất khám bệnh',
        `BS. ${doctorName} đã kết thúc khám cho bệnh nhân ${patientName}${queueLabel} — mã lịch ${codeLabel}.${invoiceNote}`,
        'SUCCESS',
        '/receptionist/queue'
      )
    )
  );

  // 4. Thông báo cho bệnh nhân ra quầy hoàn tất thủ tục/thanh toán
  await createNotification(
    appointment.patientId,
    'Buổi khám đã hoàn tất',
    `BS. ${doctorName} đã kết thúc buổi khám cho lịch hẹn ${codeLabel}. Vui lòng đến quầy lễ tân để hoàn tất thanh toán và nhận hướng dẫn.`,
    'SUCCESS',
    '/patient/payments/invoices/pending'
  );

  // 5. Làm mới cache các trang liên quan ở cả 3 vai trò
  revalidatePath('/receptionist/queue');
  revalidatePath('/receptionist/dashboard');
  revalidatePath('/receptionist/appointments');
  revalidatePath('/receptionist/today-appointments');
  revalidatePath('/receptionist/fee');
  revalidatePath('/receptionist/invoices');
  revalidatePath('/doctor/today-appointments');
  revalidatePath('/doctor/dashboard');
  revalidatePath('/doctor/appointments');
  revalidatePath('/patient/my-appointments');
  revalidatePath('/patient/dashboard');

  return {
    completed: true,
    alreadyCompleted: false,
    appointmentId: appointment.id,
    invoiceCode: syncedInvoice?.invoiceCode ?? null,
  };
}
