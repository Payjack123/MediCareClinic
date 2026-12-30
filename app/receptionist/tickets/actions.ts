'use server';

import prisma from '@/lib/prisma';
import { isUniqueConstraintError } from '@/lib/code-generator';

// 1. Get all checked-in appointments (status: 'ĐÃ XÁC NHẬN')
export async function getCheckedInAppointments(dateStr: string) {
  try {
    const appointments = await prisma.appointment.findMany({
      where: {
        bookingDate: dateStr,
        status: { in: ['ĐÃ XÁC NHẬN', 'ĐÃ CẤP SỐ'] } // Only patients who have checked in or already have a queue number
      },
      include: {
        patient: {
          include: {
            patientProfile: true
          }
        },
        doctor: true,
        invoice: {
          select: { createdAt: true }
        }
      },
      orderBy: [
        { bookingTime: 'asc' } // Sorted by booking time
      ]
    });

    // Tách trước thông tin người thân & gom mã BN để truy vấn 1 lần (tránh N+1 query)
    const parsedMeta = appointments.map((appointment: any) => {
      let displayPatientName = appointment.patient.fullName;
      let displayPhone = appointment.patient.phone || 'Chưa cập nhật';
      let isForRelative = false;
      let extractedPatientCode = 'Chưa cập nhật';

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
      }

      return { displayPatientName, displayPhone, isForRelative, extractedPatientCode };
    });

    const patientIds = Array.from(new Set(appointments.map((a) => a.patientId)));
    const relativeCodes = Array.from(
      new Set(
        parsedMeta
          .filter((m) => m.isForRelative && m.extractedPatientCode !== 'Chưa cập nhật')
          .map((m) => m.extractedPatientCode)
      )
    );

    const [checkInNotifs, relativeUsers] = await Promise.all([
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
      relativeCodes.length > 0
        ? prisma.user.findMany({
            where: { patientProfile: { patientCode: { in: relativeCodes } } },
            select: {
              gender: true,
              dob: true,
              patientProfile: { select: { patientCode: true } }
            }
          })
        : Promise.resolve([]),
    ]);

    const relativeByCode = new Map<string, { gender: string | null; dob: string | null }>();
    for (const u of relativeUsers) {
      const code = u.patientProfile?.patientCode;
      if (code && !relativeByCode.has(code)) {
        relativeByCode.set(code, { gender: u.gender, dob: u.dob });
      }
    }

    const result = appointments.map((appointment: any, idx: number) => {
      const { displayPatientName, displayPhone, isForRelative, extractedPatientCode } = parsedMeta[idx];

      let finalGender = isForRelative ? 'Chưa cập nhật' : (appointment.patient.gender || 'Chưa cập nhật');
      let finalDob = isForRelative ? 'Chưa cập nhật' : (appointment.patient.dob || 'Chưa cập nhật');
      const finalPatientCode = isForRelative ? extractedPatientCode : (appointment.patient.patientProfile?.patientCode || 'Chưa cập nhật');

      if (isForRelative && extractedPatientCode !== 'Chưa cập nhật') {
        const relativeUser = relativeByCode.get(extractedPatientCode);
        if (relativeUser) {
          finalGender = relativeUser.gender || 'Chưa cập nhật';
          finalDob = relativeUser.dob || 'Chưa cập nhật';
        }
      }

      // Format birth year
      let yob = 'Chưa cập nhật';
      if (finalDob !== 'Chưa cập nhật') {
        yob = finalDob.substring(0, 4); // YYYY-MM-DD
        if (!yob.startsWith('19') && !yob.startsWith('20')) {
          const parts = finalDob.split('-');
          if (parts.length === 3) yob = parts[0]; // Format is sometimes YYYY-MM-DD
        }
      }

      const codeMarker = appointment.appointmentCode || `#${appointment.id}`;
      const matchedNotif = checkInNotifs.find(
        (n) =>
          n.userId === appointment.patientId &&
          n.message.includes(codeMarker) &&
          (n.message.includes('check-in') || n.message.includes('ĐÃ XÁC NHẬN'))
      );
      const checkInDate = matchedNotif?.createdAt || appointment.invoice?.createdAt || appointment.createdAt;

      return {
        id: appointment.id,
        name: displayPatientName,
        yob: yob,
        gender: finalGender,
        dob: finalDob,
        age: finalDob !== 'Chưa cập nhật' && yob !== 'Chưa cập nhật' ? new Date().getFullYear() - parseInt(yob) : 0,
        code: appointment.appointmentCode || `LH${appointment.bookingDate.replace(/\//g, '').substring(0, 6)}-${String(appointment.id).padStart(5, '0')}`,
        patientCode: finalPatientCode,
        time: appointment.bookingTime,
        doctor: `BS. ${appointment.doctor.fullName}`,
        doctorId: appointment.doctorId,
        specialty: appointment.specialty,
        room: appointment.room || 'Phòng 201 - Tầng 2', // Default fallback
        checkinTime: checkInDate
          ? new Date(checkInDate).toLocaleTimeString('vi-VN', {
              hour: '2-digit',
              minute: '2-digit',
              timeZone: 'Asia/Ho_Chi_Minh',
            })
          : appointment.bookingTime,
        status: appointment.status === 'ĐÃ XÁC NHẬN' ? 'Đã check-in' : 'Đã cấp số',
        phone: displayPhone,
        address: appointment.patient.address || 'Chưa cập nhật',
        queueNumber: (appointment as any).queueNumber || null // Type workaround for newly added field
      };
    });

    return { success: true, data: result };
  } catch (error) {
    console.error('Lỗi khi lấy danh sách check-in:', error);
    return { success: false, data: [] };
  }
}

// 2. Issue a queue number for a checked-in patient (chống trùng bằng @@unique([doctorId, bookingDate, queueNumber]) + retry)
export async function issueQueueNumber(appointmentId: number, dateStr: string) {
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const result = await prisma.$transaction(async (tx) => {
          const appointment = await tx.appointment.findUnique({
            where: { id: appointmentId }
          });
          
          if (!appointment) throw new Error('Không tìm thấy lịch hẹn');
          if (appointment.status === 'ĐÃ CẤP SỐ') throw new Error('Lịch hẹn đã được cấp số');

          const todayAppointments = await tx.appointment.findMany({
            where: {
              doctorId: appointment.doctorId,
              bookingDate: dateStr,
              queueNumber: { not: null }
            },
            select: { queueNumber: true }
          });

          let nextNumber = 1;
          if (todayAppointments.length > 0) {
            const numbers = todayAppointments
              .map((a: any) => parseInt(a.queueNumber?.replace('A', '') || '0'))
              .filter((n: number) => !isNaN(n));
            
            if (numbers.length > 0) {
              nextNumber = Math.max(...numbers) + 1;
            }
          }

          const newQueueString = `A${String(nextNumber + attempt).padStart(3, '0')}`;

          await tx.appointment.update({
            where: { id: appointmentId },
            data: {
              status: 'ĐÃ CẤP SỐ',
              queueNumber: newQueueString
            }
          });

          return { success: true, queueNumber: newQueueString };
        });

        return result;
      } catch (txError) {
        if (isUniqueConstraintError(txError, 'queueNumber') && attempt < 5) {
          continue;
        }
        throw txError;
      }
    }

    return { success: false, message: 'Không thể cấp số lúc này. Vui lòng thử lại.' };
  } catch (error: any) {
    console.error('Lỗi khi cấp số:', error);
    return { success: false, message: error.message || 'Không thể cấp số lúc này.' };
  }
}

// 3. Get Queue Stats for Sidebar
export async function getRoomQueueStats(dateStr: string, doctorId?: number) {
  try {
    const whereClause: any = {
      bookingDate: dateStr,
      queueNumber: { not: null }
    };
    
    if (doctorId) {
      whereClause.doctorId = doctorId;
    }

    const queueList = await prisma.appointment.findMany({
      where: whereClause,
      include: {
        patient: true,
        doctor: true
      },
      orderBy: { queueNumber: 'asc' }
    });

    const formattedQueue = queueList.map((a: any) => {
      let qStatus = 'Chưa gọi';
      if (a.status === 'HOÀN THÀNH') qStatus = 'Đã khám';
      else if (a.status === 'ĐANG KHÁM') qStatus = 'Đang khám';
      else if (a.status === 'ĐÃ CẤP SỐ') qStatus = 'Đang chờ';
      
      return {
        queueNumber: a.queueNumber,
        patientName: a.patient.fullName,
        doctorName: `BS. ${a.doctor.fullName}`,
        time: a.bookingTime,
        status: qStatus,
        room: a.room || 'Phòng khám',
        rawStatus: a.status
      };
    });

    return { success: true, queueList: formattedQueue };
  } catch (error) {
    console.error('Lỗi khi lấy stats hàng đợi:', error);
    return { success: false, queueList: [] };
  }
}
