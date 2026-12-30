'use server';

import prisma from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import { syncPatientInvoices } from '@/lib/billing';
import { bookingDateAliases } from '@/lib/booking-utils';
import { isUniqueConstraintError } from '@/lib/code-generator';
import {
  EXAM_STARTED_NOTIFICATION_TITLE,
  formatDoctorLabel,
  isCompletedStatus,
  isExaminingStatus,
  matchesAppointmentMarker,
  RECEPTIONIST_CANNOT_COMPLETE_MESSAGE,
  sortQueueItems,
} from '@/lib/queue-rules';
import {
  callAppointmentToExamination,
  callNextAvailableAppointment,
  type QueueCallFilters,
} from '@/lib/queue-service';

function revalidateQueueViews() {
  revalidatePath('/receptionist/queue');
  revalidatePath('/receptionist/dashboard');
  revalidatePath('/doctor/today-appointments');
  revalidatePath('/doctor/appointments');
  revalidatePath('/doctor/my-appointments');
  revalidatePath('/doctor/dashboard');
}

// 1. Get all queue appointments for a specific date
export async function getQueueList(dateStr: string) {
  try {
    const dateAliases = bookingDateAliases(dateStr);
    const appointments = await prisma.appointment.findMany({
      where: {
        bookingDate: dateAliases.length > 0 ? { in: dateAliases } : dateStr,
        status: { in: ['ĐÃ CẤP SỐ', 'ĐANG KHÁM', 'Đang khám', 'HOÀN THÀNH', 'BỎ LƯỢT'] }
      },
      include: {
        patient: { include: { patientProfile: true } },
        doctor: true,
        invoice: { select: { createdAt: true } }
      },
      orderBy: [
        { queueNumber: 'asc' },
        { id: 'asc' }
      ]
    });

    const patientIds = Array.from(new Set(appointments.map((a) => a.patientId)));
    const doctorIds = Array.from(new Set(appointments.map((a) => a.doctorId)));
    const [checkInNotifs, examStartNotifs] = await Promise.all([
      patientIds.length > 0
        ? prisma.notification.findMany({
            where: {
              userId: { in: patientIds },
              title: { in: ['Check-in lịch khám thành công', 'Cập nhật trạng thái lịch hẹn'] }
            },
            orderBy: { createdAt: 'desc' },
            select: { userId: true, message: true, createdAt: true }
          })
        : Promise.resolve([]),
      doctorIds.length > 0
        ? prisma.notification.findMany({
            where: {
              userId: { in: doctorIds },
              title: EXAM_STARTED_NOTIFICATION_TITLE,
            },
            orderBy: { createdAt: 'desc' },
            select: { userId: true, message: true, createdAt: true }
          })
        : Promise.resolve([]),
    ]);

    const result = await Promise.all(appointments.map(async (appointment: any) => {
      let displayPatientName = appointment.patient.fullName;
      let displayPhone = appointment.patient.phone || 'Chưa cập nhật';
      let displayReason = appointment.reason || 'Khám tổng quát';
      let isForRelative = false;
      let extractedPatientCode = 'Chưa cập nhật';

      // Extract relative info if booked for someone else
      if (appointment.reason && appointment.reason.startsWith('Người khám:')) {
        isForRelative = true;
        const nameMatch = appointment.reason.match(/Người khám: (.*?) - Mã BN:/);
        if (nameMatch) displayPatientName = nameMatch[1].trim();

        const codeMatch = appointment.reason.match(/- Mã BN: (.*?) - CCCD:/);
        if (codeMatch) {
          extractedPatientCode = codeMatch[1].trim();
          if (extractedPatientCode === 'Không có') extractedPatientCode = 'Chưa cập nhật';
        }
        const phoneMatch = appointment.reason.match(/- SĐT: (.*?) - ĐC:/);
        if (phoneMatch) displayPhone = phoneMatch[1].trim();
        const reasonMatch = appointment.reason.match(/\. Lý do:\s*(.*)/);
        if (reasonMatch) displayReason = reasonMatch[1].trim();
      }

      let finalGender = isForRelative ? 'Chưa cập nhật' : (appointment.patient.gender || 'Chưa cập nhật');
      let finalDob = isForRelative ? 'Chưa cập nhật' : (appointment.patient.dob || 'Chưa cập nhật');
      let finalPatientCode = isForRelative ? extractedPatientCode : (appointment.patient.patientProfile?.patientCode || 'Chưa cập nhật');

      // Fetch relative details if possible
      if (isForRelative && extractedPatientCode !== 'Chưa cập nhật') {
        try {
          const relativeUser = await prisma.user.findFirst({
            where: { patientProfile: { patientCode: extractedPatientCode } }
          });
          if (relativeUser) {
            finalGender = relativeUser.gender || 'Chưa cập nhật';
            finalDob = relativeUser.dob || 'Chưa cập nhật';
          }
        } catch (e) {
          console.error("Lỗi khi tìm người thân:", e);
        }
      }

      let age = 0;
      if (finalDob && finalDob !== 'Chưa cập nhật') {
        const parts = finalDob.split('-');
        if (parts.length === 3) {
          age = new Date().getFullYear() - parseInt(parts[0]);
        }
      }

      const codeMarker = appointment.appointmentCode || `#${appointment.id}`;
      const matchedNotif = checkInNotifs.find(
        (n) =>
          n.userId === appointment.patientId &&
          n.message.includes(codeMarker) &&
          (n.message.includes('check-in') || n.message.includes('ĐÃ XÁC NHẬN'))
      );
      const checkInTime = new Date(
        matchedNotif?.createdAt || appointment.invoice?.createdAt || appointment.createdAt
      );
      const now = new Date();
      let waitingMinutes = Math.floor((now.getTime() - checkInTime.getTime()) / 60000);
      if (waitingMinutes < 0) waitingMinutes = 0;
      
      const matchedStartNotif = isExaminingStatus(appointment.status)
        ? examStartNotifs.find(
            (n) =>
              n.userId === appointment.doctorId &&
              matchesAppointmentMarker(n.message, appointment.appointmentCode, appointment.id)
          )
        : null;

      let mappedStatus = appointment.status;
      if (mappedStatus === 'ĐÃ CẤP SỐ') mappedStatus = 'Đang chờ';
      else if (isExaminingStatus(mappedStatus)) mappedStatus = 'Đang khám';
      else if (mappedStatus === 'HOÀN THÀNH') mappedStatus = 'Đã khám';
      else if (mappedStatus === 'BỎ LƯỢT') mappedStatus = 'Bỏ lượt';

      return {
        id: appointment.id,
        patientId: appointment.patientId,
        doctorId: appointment.doctorId,
        queueNumber: appointment.queueNumber || 'N/A',
        name: displayPatientName,
        gender: finalGender,
        age: age,
        dob: finalDob,
        phone: displayPhone,
        appointmentCode: appointment.appointmentCode || 'N/A',
        patientCode: finalPatientCode,
        appointmentTime: appointment.bookingTime,
        checkInTime: checkInTime.toLocaleTimeString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Asia/Ho_Chi_Minh',
        }),
        waitTime: `${waitingMinutes} phút`,
        status: mappedStatus,
        doctor: formatDoctorLabel(appointment.doctor.fullName),
        specialty: appointment.specialty,
        room: appointment.room || 'Phòng 201',
        rawRoom: appointment.room || null,
        examStartedAt: matchedStartNotif ? new Date(matchedStartNotif.createdAt).toISOString() : null,
        reason: displayReason,
        hasInsurance: true // Mock data for now
      };
    }));

    return {
      success: true,
      data: sortQueueItems(result),
      serverNow: new Date().toISOString(),
    };
  } catch (error) {
    console.error('Lỗi khi lấy danh sách hàng đợi:', error);
    return { success: false, data: [], serverNow: new Date().toISOString() };
  }
}

// 2. Call Patient (chỉ cho phép gọi khi phòng khám và bác sĩ hiện không có bệnh nhân ĐANG KHÁM)
export async function callPatient(appointmentId: number) {
  try {
    const result = await callAppointmentToExamination(appointmentId);
    if (result.success) {
      revalidateQueueViews();
    }
    return result;
  } catch (error) {
    console.error('Lỗi khi gọi bệnh nhân:', error);
    return { success: false, message: 'Không thể gọi bệnh nhân lúc này.' };
  }
}

// 3. Call Next Patient (chỉ gọi bệnh nhân chờ đầu tiên thuộc phòng & bác sĩ đang trống)
export async function callNextPatient(dateStr: string, filters?: QueueCallFilters) {
  try {
    const result = await callNextAvailableAppointment(dateStr, filters);
    if (result.success) {
      revalidateQueueViews();
    }
    return result;
  } catch (error) {
    console.error('Lỗi khi gọi bệnh nhân tiếp theo:', error);
    return { success: false, message: 'Có lỗi xảy ra.' };
  }
}

// 4. Update Status (Hủy, Bỏ lượt — Lễ tân KHÔNG được tự kết thúc khám thay bác sĩ)
export async function updateQueueStatus(appointmentId: number, newStatus: string) {
  try {
    if (isCompletedStatus(newStatus)) {
      return {
        success: false,
        code: 'DOCTOR_ONLY_COMPLETION',
        message: RECEPTIONIST_CANNOT_COMPLETE_MESSAGE,
      };
    }

    if (isExaminingStatus(newStatus)) {
      return await callPatient(appointmentId);
    }

    const updated = await prisma.appointment.update({
      where: { id: appointmentId },
      data: { status: newStatus },
      select: { patientId: true }
    });
    if (newStatus === 'ĐÃ HỦY' || newStatus === 'BỎ LƯỢT') {
      await syncPatientInvoices(updated.patientId);
    }
    revalidateQueueViews();
    return { success: true };
  } catch (error) {
    console.error('Lỗi khi cập nhật trạng thái:', error);
    return { success: false, message: 'Không thể cập nhật trạng thái.' };
  }
}

// 5. Chuyển lượt (Move to the end of the queue - chống trùng bằng @@unique([doctorId, bookingDate, queueNumber]) + retry)
export async function transferTurn(appointmentId: number, dateStr: string) {
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const targetAppointment = await prisma.appointment.findUnique({
          where: { id: appointmentId },
          select: { doctorId: true, bookingDate: true }
        });
        if (!targetAppointment) {
          return { success: false, message: 'Không tìm thấy lịch hẹn.' };
        }

        // Tìm số thứ tự cao nhất trong ngày (của cả ngày & riêng bác sĩ) để đẩy xuống cuối hàng
        const todayAppointments = await prisma.appointment.findMany({
          where: {
            OR: [
              { bookingDate: dateStr },
              { doctorId: targetAppointment.doctorId, bookingDate: targetAppointment.bookingDate }
            ],
            queueNumber: { not: null }
          },
          select: { queueNumber: true }
        });

        let nextNumber = 1;
        if (todayAppointments.length > 0) {
          const numbers = todayAppointments
            .map((a) => parseInt(a.queueNumber?.replace('A', '') || '0', 10))
            .filter((n) => !isNaN(n));
          
          if (numbers.length > 0) {
            nextNumber = Math.max(...numbers) + 1;
          }
        }

        const newQueueString = `A${String(nextNumber + attempt).padStart(3, '0')}`;

        await prisma.appointment.update({
          where: { id: appointmentId },
          data: {
            status: 'ĐÃ CẤP SỐ',
            queueNumber: newQueueString
          }
        });

        revalidatePath('/receptionist/queue');
        return { success: true, newQueueNumber: newQueueString };
      } catch (err) {
        if (isUniqueConstraintError(err, 'queueNumber') && attempt < 5) {
          continue;
        }
        throw err;
      }
    }

    return { success: false, message: 'Không thể chuyển lượt lúc này.' };
  } catch (error) {
    console.error('Lỗi khi chuyển lượt:', error);
    return { success: false, message: 'Không thể chuyển lượt lúc này.' };
  }
}

// 6. Lấy dữ liệu metadata cho bộ lọc (Chuyên khoa, Phòng khám, Bác sĩ)
export async function getFilterMetadata() {
  try {
    const specialties = await prisma.specialty.findMany({ select: { name: true } });
    const clinics = await prisma.clinic.findMany({ select: { name: true, roomNumber: true } });
    const doctors = await prisma.user.findMany({ 
      where: { role: 'DOCTOR', status: 'Hoạt động' },
      select: { fullName: true } 
    });

    const uniqueSpecialties = Array.from(new Set(specialties.map(s => s.name)));
    
    // Format room number properly (e.g., "Phòng 201")
    const uniqueRooms = Array.from(
      new Set(
        clinics
          .filter(c => c.roomNumber)
          .map(c => {
            const rn = c.roomNumber as string;
            return rn.toLowerCase().startsWith('phòng') ? rn : `Phòng ${rn}`;
          })
      )
    ).sort();
    
    const uniqueDoctors = Array.from(new Set(doctors.map(d => `BS. ${d.fullName}`)));

    return {
      success: true,
      data: {
        specialties: uniqueSpecialties,
        rooms: uniqueRooms,
        doctors: uniqueDoctors
      }
    };
  } catch (error) {
    console.error('Lỗi khi lấy filter metadata:', error);
    return { success: false, data: { specialties: [], rooms: [], doctors: [] } };
  }
}
