'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import prisma from '@/lib/prisma';
import { normalizeBookingDate, vietnamDateTime } from '@/lib/booking-utils';
import { getInsuranceBenefit } from '@/lib/insurance-benefits';
import { createNotification } from '@/app/actions/notifications';
import { notifyReceptionistsOfBhytVerificationNeeded } from '@/lib/bhyt-notifications';
import {
  getPatientBhytVerification,
  isBhytVerifiedForProfile,
  markPatientBhytPending,
  resolveBhytVerificationStatus,
} from '@/lib/insurance-verification';

async function getCurrentPatient() {
  const cookieStore = await cookies();
  const userId = Number(cookieStore.get('user_id')?.value);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    return { success: false as const, code: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để xem thông tin bảo hiểm.' };
  }

  const patient = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true, fullName: true, dob: true, gender: true, address: true, role: true, status: true,
      patientProfile: { select: { patientCode: true, bhyt: true, insurance: true, insuranceGroup: true } },
    },
  });
  if (!patient || patient.status !== 'Hoạt động') {
    return { success: false as const, code: 'AUTH_REQUIRED', message: 'Phiên đăng nhập không còn hợp lệ. Vui lòng đăng nhập lại.' };
  }
  if (patient.role !== 'PATIENT') {
    return { success: false as const, code: 'FORBIDDEN', message: 'Chức năng này dành cho tài khoản bệnh nhân.' };
  }
  return { success: true as const, patient };
}

function statusKey(status: string) {
  return status.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').trim().toUpperCase();
}

export async function getInsuranceData(year?: number) {
  try {
    const session = await getCurrentPatient();
    if (!session.success) return session;

    const policyDate = vietnamDateTime().date;
    const currentYear = Number(policyDate.slice(0, 4));
    const selectedYear = year ?? currentYear;
    if (!Number.isInteger(selectedYear) || selectedYear < 1000 || selectedYear > 9999) {
      return { success: false as const, code: 'VALIDATION', message: 'Năm tra cứu không hợp lệ.' };
    }

    const { patient } = session;
    const benefit = getInsuranceBenefit(patient.patientProfile?.insuranceGroup, policyDate);
    const verifyRecord = await getPatientBhytVerification(patient.id);
    const verificationStatus = resolveBhytVerificationStatus(patient.patientProfile, verifyRecord);
    const invoices = await prisma.invoice.findMany({
      where: { patientId: patient.id, insuranceAmount: { gt: 0 } },
      select: {
        id: true, invoiceCode: true, totalAmount: true, insuranceAmount: true, finalAmount: true,
        status: true, createdAt: true,
        appointment: { select: { bookingDate: true, specialty: true, room: true } },
        doctor: { select: { fullName: true } },
        items: { select: { name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const allHistory = invoices.map(invoice => {
      const bookingDate = (invoice.appointment?.bookingDate || '').replace(/^(\d{1,2})\/(\d{1,2})\//, (_, day: string, month: string) => `${day.padStart(2, '0')}/${month.padStart(2, '0')}/`);
      const date = normalizeBookingDate(bookingDate) || vietnamDateTime(invoice.createdAt).date;
      const status = statusKey(invoice.status);
      const statusKind = status === 'DA THANH TOAN' ? 'paid' as const
        : ['HUY', 'DA HUY'].includes(status) ? 'cancelled' as const : 'pending' as const;
      return {
        id: invoice.id,
        invoiceCode: invoice.invoiceCode,
        date,
        clinic: invoice.appointment?.room || 'Chưa ghi nhận phòng khám',
        doctor: invoice.doctor.fullName,
        service: invoice.items.map(item => item.name).join(', ') || invoice.appointment?.specialty || 'Chưa ghi nhận dịch vụ',
        totalCost: invoice.totalAmount,
        insuranceDeduction: invoice.insuranceAmount,
        patientAmount: invoice.finalAmount,
        status: invoice.status,
        statusKind,
      };
    }).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

    const years = [...new Set([currentYear, selectedYear, ...allHistory.map(item => Number(item.date.slice(0, 4)))])].sort((a, b) => b - a);
    const usageHistory = allHistory.filter(item => Number(item.date.slice(0, 4)) === selectedYear);
    const paidInvoices = usageHistory.filter(item => item.statusKind === 'paid');
    const totalCost = paidInvoices.reduce((sum, item) => sum + item.totalCost, 0);
    const insuranceDeduction = paidInvoices.reduce((sum, item) => sum + item.insuranceDeduction, 0);
    const patientPaid = paidInvoices.reduce((sum, item) => sum + item.patientAmount, 0);

    return {
      success: true as const,
      data: {
        policyDate,
        patientInfo: {
          name: patient.fullName,
          code: patient.patientProfile?.patientCode && patient.patientProfile.patientCode !== 'BN-NEW'
            ? patient.patientProfile.patientCode : `BN${patient.id.toString().padStart(4, '0')}`,
          dob: patient.dob || '', gender: patient.gender || '', address: patient.address || '',
        },
        insuranceInfo: {
          cardNumber: patient.patientProfile?.bhyt || '',
          registrationPlace: patient.patientProfile?.insurance || '',
          groupCode: benefit?.code || '',
          groupLabel: benefit?.label || '',
          coveragePercent: benefit?.coveragePercent ?? null,
        },
        verificationInfo: {
          status: verificationStatus,
          verifiedAt: verificationStatus === 'VERIFIED' ? verifyRecord?.verifiedAt ?? null : null,
          verifiedBy: verificationStatus === 'VERIFIED' ? verifyRecord?.verifiedBy ?? null : null,
        },
        usageHistory,
        years,
        overview: {
          year: selectedYear, totalCost, insuranceDeduction, patientPaid, paidCount: paidInvoices.length,
          coverageRatio: totalCost > 0 ? Math.round(insuranceDeduction / totalCost * 1000) / 10 : 0,
        },
      },
    };
  } catch (error) {
    console.error('Lỗi tải thông tin bảo hiểm:', error);
    return { success: false as const, code: 'SERVER_ERROR', message: 'Không thể tải thông tin bảo hiểm. Vui lòng thử lại.' };
  }
}

export async function updatePatientInsurance(input: unknown) {
  try {
    const session = await getCurrentPatient();
    if (!session.success) return session;

    if (!input || typeof input !== 'object' || !('cardNumber' in input) || !('registrationPlace' in input)
      || typeof input.cardNumber !== 'string' || typeof input.registrationPlace !== 'string') {
      return { success: false as const, code: 'VALIDATION', message: 'Thông tin thẻ không hợp lệ.' };
    }
    const cardNumber = input.cardNumber.replace(/[\s-]/g, '').toUpperCase();
    const registrationPlace = input.registrationPlace.trim();
    if (!/^[A-Z0-9]{1,30}$/.test(cardNumber)) {
      return { success: false as const, code: 'VALIDATION', message: 'Nhập mã thẻ gồm chữ và số, tối đa 30 ký tự.' };
    }
    if (registrationPlace.length > 100) {
      return { success: false as const, code: 'VALIDATION', message: 'Nơi đăng ký khám chữa bệnh tối đa 100 ký tự.' };
    }

    if ('coveragePercent' in input) {
      return { success: false as const, code: 'VALIDATION', message: 'Mức hưởng được hệ thống xác định từ nhóm đối tượng tham gia BHYT.' };
    }
    const policyDate = vietnamDateTime().date;
    const groupCode = 'groupCode' in input ? input.groupCode : session.patient.patientProfile?.insuranceGroup ?? '';
    if (typeof groupCode !== 'string' || (groupCode !== '' && !getInsuranceBenefit(groupCode, policyDate))) {
      return { success: false as const, code: 'VALIDATION', message: 'Nhóm đối tượng tham gia BHYT không hợp lệ.' };
    }

    const saved = await prisma.patientProfile.upsert({
      where: { userId: session.patient.id },
      create: { userId: session.patient.id, bhyt: cardNumber, insurance: registrationPlace || null, insuranceGroup: groupCode || null },
      update: { bhyt: cardNumber, insurance: registrationPlace || null, insuranceGroup: groupCode || null },
      select: { bhyt: true, insurance: true, insuranceGroup: true },
    });
    const benefit = getInsuranceBenefit(saved.insuranceGroup, policyDate);

    // Kiểm tra xem bệnh nhân có thay đổi số thẻ / nhóm đối tượng so với bản đã được Lễ tân xác minh hay không.
    // Nếu chưa xác minh hoặc có thay đổi -> chuyển về trạng thái 'Chờ xác minh' và TUYỆT ĐỐI KHÔNG tự tính lại hóa đơn đã phát hành (cấm hồi tố).
    const existingVerify = await getPatientBhytVerification(session.patient.id);
    const stillVerified = isBhytVerifiedForProfile(saved, existingVerify);
    if (!stillVerified) {
      await markPatientBhytPending(session.patient.id, {
        cardNumber: saved.bhyt || cardNumber,
        groupCode: saved.insuranceGroup,
        registrationPlace: saved.insurance,
      });

      await notifyReceptionistsOfBhytVerificationNeeded({
        patientId: session.patient.id,
        patientName: session.patient.fullName,
        patientCode: session.patient.patientProfile?.patientCode,
        cardNumber: saved.bhyt || cardNumber,
        groupCode: saved.insuranceGroup,
        coveragePercent: benefit?.coveragePercent ?? 80,
        groupLabel: benefit?.label || 'Mức hưởng BHYT tiêu chuẩn (80%)',
      });
    }

    const verificationInfo = stillVerified
      ? {
          status: 'VERIFIED' as const,
          verifiedAt: existingVerify?.verifiedAt ?? null,
          verifiedBy: existingVerify?.verifiedBy ?? null,
        }
      : {
          status: 'PENDING' as const,
          verifiedAt: null,
          verifiedBy: null,
        };

    // Gửi thông báo cập nhật thẻ BHYT (nhắc bệnh nhân xuất trình tại quầy nếu cần lễ tân xác minh)
    await createNotification(
      session.patient.id,
      stillVerified ? 'Cập nhật thông tin thẻ BHYT thành công' : 'Đã lưu thẻ BHYT — Chờ lễ tân xác minh',
      stillVerified
        ? `Thông tin thẻ BHYT số ${saved.bhyt} của bạn đã được cập nhật.`
        : `Thông tin thẻ BHYT số ${saved.bhyt} đã được lưu ở trạng thái Chờ xác minh. Vui lòng xuất trình thẻ BHYT/CCCD tại quầy lễ tân để xác minh trước khi áp dụng giảm trừ cho các lượt khám mới (không tự động áp dụng hồi tố cho hóa đơn đã phát hành).`,
      stillVerified ? 'SUCCESS' : 'INFO',
      '/patient/payments/insurance'
    );
    revalidatePath('/patient/payments/insurance');
    revalidatePath('/patient/records');
    revalidatePath('/receptionist/insurance');
    revalidatePath('/receptionist/notifications');
    return {
      success: true as const,
      message: stillVerified
        ? 'Đã lưu thông tin thẻ bảo hiểm y tế.'
        : 'Đã lưu thông tin thẻ BHYT (Chờ lễ tân xác minh tại quầy trước khi áp dụng giảm trừ cho các lượt khám mới).',
      data: {
        cardNumber: saved.bhyt || '', registrationPlace: saved.insurance || '',
        groupCode: benefit?.code || '', groupLabel: benefit?.label || '', coveragePercent: benefit?.coveragePercent ?? null,
      },
      verificationInfo,
    };
  } catch (error) {
    console.error('Lỗi lưu thông tin bảo hiểm:', error);
    return { success: false as const, code: 'SERVER_ERROR', message: 'Không thể lưu thông tin thẻ. Vui lòng thử lại.' };
  }
}
