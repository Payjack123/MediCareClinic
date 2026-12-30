'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';
import { getPatientClinicalWorkflowStatus } from '@/lib/billing';
import { completeExaminationByAppointmentOrPatient } from '@/lib/examination-completion';
import { isOverdueAppointmentStatus, OVERDUE_APPOINTMENT_UI_LABEL } from '@/lib/appointment-due';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';
import { validateDoctorClinicalAccess } from '@/lib/clinical-guard';

async function resolveDoctorId(): Promise<number | null> {
  const cookieStore = await cookies();
  const signedToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(signedToken);
  if (session?.uid) return session.uid;

  const userIdStr = cookieStore.get('user_id')?.value;
  if (!userIdStr) return null;
  const parsed = parseInt(userIdStr, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

export async function getDoctorAppointmentsData(selectedDate?: string) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false, message: 'Chưa đăng nhập' };
    const doctorId = parseInt(userIdStr);

    // 1. Xác định ngày cần lấy dữ liệu (Mặc định là hôm nay)
    const today = new Date();
    const dateStr = selectedDate || 
      `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;

    // 2. Lấy thông tin Bác sĩ
    const doctor = await prisma.user.findUnique({
      where: { id: doctorId },
      include: { doctorProfile: { include: { specialty: true } } }
    });

    if (!doctor) return { success: false, message: 'Không tìm thấy bác sĩ' };

    await syncOverdueAppointmentsAndNotify({ doctorId });

    // 3. Lấy danh sách lịch khám của Bác sĩ vào NGÀY ĐÃ CHỌN
    const appointments = await prisma.appointment.findMany({
      where: {
        doctorId: doctorId,
        bookingDate: dateStr
      },
      include: {
        patient: { include: { patientProfile: true } }
      },
      orderBy: {
        bookingTime: 'asc' // Sắp xếp giờ từ sáng đến chiều
      }
    });

    // 4. Tính toán thống kê
    let completed = 0;
    let waiting = 0;
    let canceled = 0;
    let examining = 0;
    let checkedIn = 0;

    const formattedAppointments = appointments.map(apt => {
      let uiStatus = apt.status || 'Đã đặt';
      
      // Chuyển đổi trạng thái từ Lễ tân (uppercase) sang Bác sĩ (Title case)
      if (apt.status === 'ĐÃ XÁC NHẬN' || apt.status === 'ĐÃ CẤP SỐ') {
        uiStatus = 'Đã check-in';
      } else if (apt.status === 'ĐANG KHÁM') {
        uiStatus = 'Đang khám';
      } else if (apt.status === 'HOÀN THÀNH') {
        uiStatus = 'Đã khám';
      } else if (apt.status === 'ĐÃ HỦY' || apt.status === 'BỎ LƯỢT') {
        uiStatus = 'Đã hủy';
      } else if (isOverdueAppointmentStatus(apt.status)) {
        uiStatus = OVERDUE_APPOINTMENT_UI_LABEL;
      } else if (apt.status === 'CHỜ XÁC NHẬN') {
        uiStatus = 'Đã đặt';
      }

      if (uiStatus === 'Đã khám') completed++;
      else if (uiStatus === 'Đã hủy' || uiStatus === 'Không đến' || uiStatus === OVERDUE_APPOINTMENT_UI_LABEL) canceled++;
      else if (uiStatus === 'Đang khám') examining++;
      else if (uiStatus === 'Đã check-in') checkedIn++;
      else waiting++; 

      let dob = apt.patient.dob || 'N/A';

      let parsedNote = apt.reason || '';
      let patientDetails: any = null;

      if (parsedNote.startsWith('Người khám: ')) {
        const parts = parsedNote.split('. Lý do: ');
        const patientPart = parts[0]; 
        parsedNote = parts[1] || '';

        const subParts = patientPart.split(' - ');
        patientDetails = {
          name: subParts.find((p: string) => p.startsWith('Người khám: '))?.replace('Người khám: ', '') || '',
          cccd: subParts.find((p: string) => p.startsWith('CCCD: '))?.replace('CCCD: ', '') || '',
          phone: subParts.find((p: string) => p.startsWith('SĐT: '))?.replace('SĐT: ', '') || '',
          address: subParts.find((p: string) => p.startsWith('ĐC: '))?.replace('ĐC: ', '') || ''
        };
      }

      return {
        id: apt.id,
        patientId: apt.patient.id,
        patientName: patientDetails?.name || apt.patient.fullName,
        patientCode: apt.patient.patientProfile?.patientCode || `BN-${apt.patient.id}`,
        gender: apt.patient.gender || 'Nam',
        dob: dob,
        time: apt.bookingTime?.split(' - ')[0] || apt.bookingTime, 
        status: uiStatus,
        rawStatus: uiStatus,
        reason: parsedNote || 'Khám bệnh',
        patientDetails,
        patientPhone: patientDetails?.phone || apt.patient.phone,
        room: apt.specialty || doctor.doctorProfile?.specialty?.name || 'Phòng khám',
        avatar: apt.patient.avatar || `https://ui-avatars.com/api/?name=${apt.patient.fullName.replace(/ /g, '+')}&background=random`
      };
    });

    return {
      success: true,
      data: {
        doctorInfo: {
          name: doctor.fullName,
          rating: doctor.doctorProfile?.rating || 5.0,
          avatar: doctor.avatar || `https://ui-avatars.com/api/?name=${doctor.fullName.replace(/ /g, '+')}&background=172554&color=fff`
        },
        stats: {
          total: appointments.length,
          completed,
          waiting,
          canceled,
          examining,
          checkedIn
        },
        appointments: formattedAppointments,
        currentDate: dateStr
      }
    };
  } catch (error) {
    console.error('Lỗi lấy dữ liệu lịch khám:', error);
    return { success: false, message: 'Lỗi máy chủ' };
  }
}

export async function completeDoctorAppointment(appointmentId: number, force = false) {
  try {
    const doctorId = await resolveDoctorId();
    if (!doctorId) {
      return { success: false, message: 'Chưa đăng nhập' };
    }

    const appointment = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      select: { id: true, doctorId: true, patientId: true, status: true },
    });

    if (!appointment) {
      return { success: false, message: 'Không tìm thấy lịch hẹn.' };
    }
    if (appointment.doctorId !== doctorId) {
      return { success: false, message: 'Bạn không có quyền kết thúc lịch khám này.' };
    }
    if (appointment.status === 'HOÀN THÀNH') {
      return { success: true, message: 'Lượt khám này đã hoàn thành trước đó.' };
    }

    const access = await validateDoctorClinicalAccess({
      patientId: appointment.patientId,
      doctorId,
      appointmentId: appointment.id,
      action: 'complete_exam',
      allowTodayUnpaidCompleted: false,
    });
    if (!access.allowed) {
      return {
        success: false,
        message: access.message || 'Lịch hẹn hiện không ở trạng thái có thể kết thúc khám.',
      };
    }

    if (!force) {
      const workflow = await getPatientClinicalWorkflowStatus(appointment.patientId, {
        doctorId,
        appointmentId: appointment.id,
      });
      if (workflow.hasLabOrder && !workflow.hasEvaluatedLabResult) {
        return {
          success: false,
          requiresConfirmation: true,
          message:
            'Bệnh nhân vẫn còn xét nghiệm chưa có kết quả hoặc chưa được đánh giá. Bạn có chắc muốn kết thúc lượt khám ngay không?',
        };
      }
    }

    const result = await completeExaminationByAppointmentOrPatient({
      appointmentId: appointment.id,
      doctorId,
    });

    if (!result.completed && !result.alreadyCompleted) {
      return {
        success: false,
        message: result.blockedReason || 'Lịch hẹn hiện không ở trạng thái có thể kết thúc khám.',
      };
    }

    return {
      success: true,
      message: 'Đã kết thúc khám và thông báo cho quầy Lễ tân!',
    };
  } catch (error) {
    console.error('Lỗi khi bác sĩ kết thúc khám:', error);
    return { success: false, message: 'Lỗi hệ thống khi kết thúc khám.' };
  }
}