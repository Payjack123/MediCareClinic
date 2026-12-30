'use server';

import prisma from '@/lib/prisma';
import { createNotification } from '@/app/actions/notifications';
import { syncPatientInvoices } from '@/lib/billing';
import { vietnamDateTime } from '@/lib/booking-utils';
import { getInsuranceBenefit } from '@/lib/insurance-benefits';
import {
  getPatientBhytVerificationsMap,
  resolveBhytVerificationStatus,
} from '@/lib/insurance-verification';
import { evaluateAppointmentOverdue, isOverdueAppointmentStatus } from '@/lib/appointment-due';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';

export async function searchAppointment(query: string, searchType?: string, appointmentId?: number) {
  try {
    await syncOverdueAppointmentsAndNotify(
      appointmentId && Number.isSafeInteger(appointmentId) && appointmentId > 0
        ? { appointmentId }
        : undefined
    );

    const todayDate = new Date();
    const todayStr = `${String(todayDate.getDate()).padStart(2, '0')}/${String(todayDate.getMonth() + 1).padStart(2, '0')}/${todayDate.getFullYear()}`;

    const cleanQuery = query.trim();
    let whereClause: any = {};

    if (appointmentId && Number.isSafeInteger(appointmentId) && appointmentId > 0) {
      whereClause = { id: appointmentId };
    } else if (cleanQuery.startsWith('LH')) {
      whereClause = { appointmentCode: cleanQuery };
    } else if (cleanQuery.startsWith('BN')) {
      whereClause = {
        status: 'CHỜ XÁC NHẬN',
        patient: { patientProfile: { patientCode: cleanQuery } }
      };
    } else if (/^\d{10,11}$/.test(cleanQuery)) {
      whereClause = {
        status: 'CHỜ XÁC NHẬN',
        patient: { phone: cleanQuery }
      };
    } else if (/^\d{12}$/.test(cleanQuery)) {
      whereClause = {
        status: 'CHỜ XÁC NHẬN',
        patient: { patientProfile: { cccd: cleanQuery } }
      };
    } else {
      // Fallback: try appointment code
      whereClause = { appointmentCode: cleanQuery };
    }

    const appointments = await prisma.appointment.findMany({
      where: whereClause,
      include: {
        patient: { include: { patientProfile: true } },
        doctor: true,
      }
    });

    if (!appointments || appointments.length === 0) {
      return { success: false, error: 'Không tìm thấy lịch hẹn phù hợp.' };
    }

    // Sắp xếp ngày hẹn từ mới nhất đến cũ nhất (giảm dần)
    appointments.sort((a, b) => {
      const parseDate = (dString: string) => {
        if (!dString) return 0;
        const parts = dString.split('/');
        if (parts.length === 3) {
          return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0])).getTime();
        }
        return 0;
      };
      return parseDate(b.bookingDate) - parseDate(a.bookingDate);
    });

    const verifyMap = await getPatientBhytVerificationsMap(
      appointments.map((a) => a.patientId)
    );
    const policyDate = vietnamDateTime().date;

    // Format the response for the frontend (Map to array)
    const result = await Promise.all(appointments.map(async appointment => {
      let displayPatientName = appointment.patient.fullName;
      let displayPhone = appointment.patient.phone || 'Chưa cập nhật';
      let displayCccd = appointment.patient.patientProfile?.cccd || 'Chưa cập nhật';
      let isForRelative = false;
      let extractedPatientCode = 'Chưa cập nhật';

      // Extract real patient info if booked for someone else
      if (appointment.reason && appointment.reason.startsWith('Người khám:')) {
        isForRelative = true;
        const nameMatch = appointment.reason.match(/Người khám: (.*?) - Mã BN:/);
        if (nameMatch) displayPatientName = nameMatch[1].trim();

        const codeMatch = appointment.reason.match(/- Mã BN: (.*?) - CCCD:/);
        if (codeMatch) {
          extractedPatientCode = codeMatch[1].trim();
          if (extractedPatientCode === 'Không có') extractedPatientCode = 'Chưa cập nhật';
        }

        const cccdMatch = appointment.reason.match(/- CCCD: (.*?) - SĐT:/);
        if (cccdMatch) {
          const extractedCccd = cccdMatch[1].trim();
          displayCccd = extractedCccd === 'Không có' ? 'Chưa cập nhật' : extractedCccd;
        }

        const phoneMatch = appointment.reason.match(/- SĐT: (.*?) - ĐC:/);
        if (phoneMatch) displayPhone = phoneMatch[1].trim();
      }

      let finalGender = isForRelative ? 'Chưa cập nhật' : (appointment.patient.gender || 'Chưa cập nhật');
      let finalDob = isForRelative ? 'Chưa cập nhật' : (appointment.patient.dob || 'Chưa cập nhật');
      let finalPatientCode = isForRelative ? extractedPatientCode : (appointment.patient.patientProfile?.patientCode || 'Chưa cập nhật');
      let finalBhyt = isForRelative ? 'Chưa cập nhật' : (appointment.patient.patientProfile?.bhyt || 'Chưa cập nhật');

      // Fetch relative details if possible
      if (isForRelative && extractedPatientCode !== 'Chưa cập nhật') {
        try {
          const relativeUser = await prisma.user.findFirst({
            where: { patientProfile: { patientCode: extractedPatientCode } },
            include: { patientProfile: true }
          });
          if (relativeUser) {
            finalGender = relativeUser.gender || 'Chưa cập nhật';
            finalDob = relativeUser.dob || 'Chưa cập nhật';
            finalBhyt = relativeUser.patientProfile?.bhyt || 'Chưa cập nhật';
          }
        } catch (e) {
          console.error("Lỗi khi tìm người thân:", e);
        }
      }

      const verifyRecord = isForRelative ? null : verifyMap.get(appointment.patientId) || null;
      const bhytVerificationStatus = isForRelative
        ? 'NONE'
        : resolveBhytVerificationStatus(appointment.patient.patientProfile, verifyRecord);
      const bhytBenefit = isForRelative
        ? null
        : getInsuranceBenefit(appointment.patient.patientProfile?.insuranceGroup, policyDate);

      return {
        id: appointment.id,
        patientId: appointment.patientId,
        patientName: displayPatientName,
        patientCode: finalPatientCode,
        dob: finalDob,
        gender: finalGender,
        phone: displayPhone,
        cccd: displayCccd,
        bhyt: finalBhyt,
        bhytRegistrationPlace: isForRelative ? '' : (appointment.patient.patientProfile?.insurance || ''),
        bhytGroupCode: isForRelative ? '' : (appointment.patient.patientProfile?.insuranceGroup || ''),
        bhytGroupLabel: bhytBenefit?.label || (finalBhyt !== 'Chưa cập nhật' ? 'Mức hưởng tiêu chuẩn (80%)' : ''),
        bhytCoveragePercent: finalBhyt !== 'Chưa cập nhật' ? (bhytBenefit?.coveragePercent ?? 80) : 0,
        bhytVerificationStatus,
        appointmentCode: appointment.appointmentCode || `LH${appointment.bookingDate.replace(/\//g, '').substring(0, 6)}-${String(appointment.id).padStart(5, '0')}`,
        bookingDate: appointment.bookingDate,
        bookingTime: appointment.bookingTime,
        status: appointment.status, // CHỜ XÁC NHẬN, ĐÃ XÁC NHẬN, etc.
        paymentMethod: appointment.paymentMethod,
        paymentStatus: appointment.paymentStatus,
        doctorName: `BS. ${appointment.doctor.fullName}`,
        specialty: appointment.specialty,
        room: appointment.room || 'Chưa xếp phòng',
        createdAt: appointment.createdAt.toLocaleString('vi-VN'),
      };
    }));

    return { success: true, data: result };

  } catch (error) {
    console.error("Error searching appointment:", error);
    return { success: false, error: "Lỗi hệ thống khi tìm kiếm." };
  }
}

export async function confirmCheckIn(appointmentId: number) {
  try {
    const app = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: { patient: { select: { fullName: true } } },
    });
    if (!app) return { success: false, error: "Lịch hẹn không tồn tại." };
    if (isOverdueAppointmentStatus(app.status)) {
      return { success: false, error: "Lịch hẹn này đã quá hạn khám, không thể check-in." };
    }
    const overdueEval = evaluateAppointmentOverdue(app.bookingDate, app.bookingTime, app.status);
    if (overdueEval.isOverdue) {
      await syncOverdueAppointmentsAndNotify({ appointmentId: app.id });
      return { success: false, error: "Lịch hẹn này đã quá giờ khám và vừa được chuyển sang trạng thái Quá hạn." };
    }
    if (app.status !== 'CHỜ XÁC NHẬN') return { success: false, error: "Lịch hẹn đã được xử lý." };

    await prisma.appointment.update({
      where: { id: appointmentId },
      data: { status: 'ĐÃ XÁC NHẬN' }
    });

    // KHÔNG tạo hóa đơn 150k ngay lúc check-in — hóa đơn sẽ được tổng hợp đầy đủ 1 lần khi bác sĩ hoàn tất khám
    await createNotification(
      app.patientId,
      'Check-in lịch khám thành công',
      `Lịch hẹn ${app.appointmentCode || `#${app.id}`} ngày ${app.bookingDate} lúc ${app.bookingTime} đã được lễ tân xác nhận check-in. Hóa đơn viện phí sẽ được tổng hợp đầy đủ sau khi bác sĩ hoàn tất khám.`,
      'SUCCESS',
      '/patient/my-appointments'
    );

    if (app.doctorId) {
      await createNotification(
        app.doctorId,
        'Bệnh nhân đã check-in chờ khám',
        `Bệnh nhân ${app.patient?.fullName || 'bệnh nhân'} đã hoàn tất check-in cho lịch hẹn ${app.appointmentCode || `#${app.id}`} (${app.bookingDate} lúc ${app.bookingTime}).`,
        'APPOINTMENT',
        '/doctor/today-appointments'
      );
    }

    return { success: true };
  } catch (error) {
    console.error("Error confirming check-in:", error);
    return { success: false, error: "Lỗi hệ thống khi check-in." };
  }
}

export async function confirmPayment(appointmentId: number) {
  try {
    const app = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: { patient: { select: { fullName: true } } },
    });
    if (!app) return { success: false, error: "Lịch hẹn không tồn tại." };

    await prisma.appointment.update({
      where: { id: appointmentId },
      data: { paymentStatus: 'ĐÃ THANH TOÁN' }
    });

    return { success: true };
  } catch (error) {
    console.error("Error confirming payment:", error);
    return { success: false, error: "Lỗi hệ thống khi thu tiền." };
  }
}

export async function cancelNoShow(appointmentId: number) {
  try {
    const app = await prisma.appointment.findUnique({ 
      where: { id: appointmentId },
      include: { patient: { include: { patientProfile: true } } }
    });
    if (!app) return { success: false, error: "Lịch hẹn không tồn tại." };

    await prisma.$transaction(async (tx: any) => {
      // 1. Đổi trạng thái lịch hẹn
      await tx.appointment.update({
        where: { id: appointmentId },
        data: { status: 'ĐÃ HỦY' }
      });

      // 2. Tăng điểm noShowCount
      if (app.patient.patientProfile) {
        await tx.patientProfile.update({
          where: { userId: app.patientId },
          data: { noShowCount: { increment: 1 } }
        });
      }
    });

    // Dọn hóa đơn tạm chưa thanh toán nếu có
    await syncPatientInvoices(app.patientId);

    return { success: true };
  } catch (error) {
    console.error("Error cancelling no-show:", error);
    return { success: false, error: "Lỗi hệ thống khi hủy bùng kèo." };
  }
}

export async function getQueueAndHistory() {
  try {
    const todayDate = new Date();
    const todayStr = `${String(todayDate.getDate()).padStart(2, '0')}/${String(todayDate.getMonth() + 1).padStart(2, '0')}/${todayDate.getFullYear()}`;

    const todayAppointments = await prisma.appointment.findMany({
      where: {
        bookingDate: todayStr,
      },
      include: {
        patient: { select: { fullName: true } }
      },
      orderBy: { bookingTime: 'asc' }
    });

    const queue = todayAppointments
      .filter(a => a.status === 'ĐÃ XÁC NHẬN' || a.status === 'ĐANG KHÁM')
      .map(a => ({
        id: a.id,
        patientName: a.patient.fullName,
        time: a.bookingTime,
        status: a.status, // ĐÃ XÁC NHẬN -> Đang chờ, ĐANG KHÁM -> Đang khám
        code: a.queueNumber || `LH${String(a.id).slice(-4)}`
      }));

    const history = todayAppointments
      .filter(a => a.status === 'ĐÃ XÁC NHẬN' || a.status === 'ĐANG KHÁM' || a.status === 'HOÀN THÀNH')
      .sort((a, b) => b.id - a.id)
      .slice(0, 10)
      .map(a => ({
        id: a.id,
        patientName: a.patient.fullName,
        date: a.bookingDate,
        time: a.bookingTime,
        status: 'Đã vào khám',
        code: a.queueNumber || `LH${String(a.id).slice(-4)}`
      }));

    return { success: true, data: { queue, history } };
  } catch (error) {
    console.error("Error fetching queue:", error);
    return { success: false, error: "Lỗi hệ thống khi tải hàng đợi." };
  }
}
