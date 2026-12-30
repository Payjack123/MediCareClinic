'use server';

import prisma from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import { bookingDateAliases } from '@/lib/booking-utils';
import { createNotification } from '@/app/actions/notifications';
import { syncPatientInvoices } from '@/lib/billing';
import {
  isCompletedStatus,
  isExaminingStatus,
  RECEPTIONIST_CANNOT_COMPLETE_MESSAGE,
} from '@/lib/queue-rules';
import { callAppointmentToExamination } from '@/lib/queue-service';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';

// Lấy danh sách lịch hẹn với bộ lọc
export async function getAppointments(dateStr: string, search: string, statusFilter: string) {
  try {
    await syncOverdueAppointmentsAndNotify();

    let whereClause: any = {};
    
    // Lọc theo ngày (mặc định hôm nay nếu không có)
    if (dateStr) {
      whereClause.bookingDate = { in: bookingDateAliases(dateStr) };
    }

    // Lọc theo trạng thái
    if (statusFilter && statusFilter !== 'ALL') {
      whereClause.status = statusFilter;
    }

    // Lọc theo tìm kiếm (Mã lịch hẹn, tên bệnh nhân, SĐT, Mã bệnh nhân)
    if (search) {
      whereClause.OR = [
        { appointmentCode: { contains: search } },
        {
          patient: {
            OR: [
              { fullName: { contains: search } },
              { phone: { contains: search } },
              { patientProfile: { patientCode: { contains: search } } }
            ]
          }
        },
        { reason: { contains: search } } // Có thể tìm trong lý do (chứa tên người thân)
      ];
    }

    const appointments = await prisma.appointment.findMany({
      where: whereClause,
      include: {
        patient: {
          include: { patientProfile: true }
        },
        doctor: true
      },
      orderBy: [
        { bookingDate: 'desc' },
        { bookingTime: 'asc' }
      ]
    });

    // Format dữ liệu trả về cho UI
    const formattedData = appointments.map((apt: any) => {
      let displayPatientName = apt.patient.fullName;
      let displayPhone = apt.patient.phone || 'Chưa cập nhật';
      let patientCode = apt.patient.patientProfile?.patientCode || 'Chưa cập nhật';
      
      // Xử lý logic người thân
      if (apt.reason && apt.reason.startsWith('Người khám:')) {
        const nameMatch = apt.reason.match(/Người khám: (.*?) - Mã BN:/);
        if (nameMatch) displayPatientName = nameMatch[1].trim();
        const codeMatch = apt.reason.match(/- Mã BN: (.*?) - CCCD:/);
        if (codeMatch) {
          patientCode = codeMatch[1].trim();
          if (patientCode === 'Không có') patientCode = 'Chưa cập nhật';
        }
        const phoneMatch = apt.reason.match(/- SĐT: (.*?) - ĐC:/);
        if (phoneMatch) displayPhone = phoneMatch[1].trim();
      }

      return {
        id: apt.id,
        appointmentCode: apt.appointmentCode || `LH${apt.bookingDate.replace(/\//g, '').substring(0, 6)}-${String(apt.id).padStart(5, '0')}`,
        patientCode: patientCode,
        patientName: displayPatientName,
        phone: displayPhone,
        bookingDate: apt.bookingDate,
        bookingTime: apt.bookingTime,
        doctorName: `BS. ${apt.doctor.fullName}`,
        specialty: apt.specialty,
        status: apt.status,
        reason: apt.reason || 'Không có',
        createdAt: apt.createdAt
      };
    });

    return { success: true, data: formattedData };
  } catch (error) {
    console.error('Lỗi khi lấy danh sách lịch hẹn:', error);
    return { success: false, data: [], message: 'Đã xảy ra lỗi' };
  }
}

// Cập nhật trạng thái lịch hẹn
export async function updateAppointmentStatus(appointmentId: number, newStatus: string) {
  try {
    if (isCompletedStatus(newStatus)) {
      return {
        success: false,
        message: RECEPTIONIST_CANNOT_COMPLETE_MESSAGE,
      };
    }

    let updatedAppointment;
    if (isExaminingStatus(newStatus)) {
      const callRes = await callAppointmentToExamination(appointmentId, {
        allowedStatuses: ['ĐÃ CẤP SỐ', 'BỎ LƯỢT', 'ĐÃ XÁC NHẬN'],
      });
      if (!callRes.success) {
        return { success: false, message: callRes.message || 'Không thể chuyển sang trạng thái đang khám.' };
      }
      updatedAppointment = await prisma.appointment.findUnique({ where: { id: appointmentId } });
      if (!updatedAppointment) {
        return { success: false, message: 'Không tìm thấy lịch hẹn.' };
      }
    } else {
      // Cập nhật trạng thái lịch hẹn và gửi thông báo cho bệnh nhân
      updatedAppointment = await prisma.appointment.update({
        where: { id: appointmentId },
        data: { status: newStatus }
      });
    }

    // Chỉ đồng bộ (hủy mềm hóa đơn cũ nếu có) khi hủy / bỏ lượt; không tạo hóa đơn sớm lúc check-in
    if (newStatus === 'ĐÃ HỦY' || newStatus === 'BỎ LƯỢT') {
      await syncPatientInvoices(updatedAppointment.patientId);
    }

    const notifType = newStatus === 'ĐÃ HỦY' ? 'WARNING' : newStatus === 'HOÀN THÀNH' ? 'SUCCESS' : 'APPOINTMENT';
    const notifMessage = `Lịch hẹn ${updatedAppointment.appointmentCode || `#${updatedAppointment.id}`} (${updatedAppointment.bookingDate} - ${updatedAppointment.bookingTime}) đã chuyển sang trạng thái: ${newStatus}.`;
    await createNotification(
      updatedAppointment.patientId,
      'Cập nhật trạng thái lịch hẹn',
      notifMessage,
      notifType,
      '/patient/my-appointments'
    );
    
    revalidatePath('/receptionist/appointments');
    revalidatePath('/receptionist/queue');
    return { success: true, message: 'Cập nhật thành công' };
  } catch (error) {
    console.error('Lỗi khi cập nhật trạng thái:', error);
    return { success: false, message: 'Không thể cập nhật trạng thái' };
  }
}
