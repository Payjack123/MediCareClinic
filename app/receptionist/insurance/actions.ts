'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import {
  BILLABLE_APPOINTMENT_STATUSES,
  UNPAID_INVOICE_STATUSES,
  getPatientInsuranceCoverage,
} from '@/lib/billing';
import { vietnamDateTime, normalizeBookingDate } from '@/lib/booking-utils';
import { getInsuranceBenefit } from '@/lib/insurance-benefits';
import {
  getInvoiceBhytSnapshot,
  getPatientBhytVerification,
  getPatientBhytVerificationsMap,
  isBhytVerifiedForProfile,
  markPatientBhytVerified,
  normalizeBhytCardNumber,
  resolveBhytVerificationStatus,
  saveInvoiceBhytSnapshot,
} from '@/lib/insurance-verification';
import { createNotification } from '@/app/actions/notifications';

async function resolveReceptionistName(): Promise<string> {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    const userId = userIdStr ? parseInt(userIdStr, 10) : NaN;
    if (Number.isSafeInteger(userId) && userId > 0) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { fullName: true },
      });
      if (user?.fullName) return user.fullName;
    }
  } catch {
    // Fallback
  }
  return 'Lễ tân';
}

export async function getInsuranceVerificationQueue() {
  try {
    const patients = await prisma.user.findMany({
      where: {
        role: 'PATIENT',
        patientProfile: {
          bhyt: { not: null },
        },
      },
      include: {
        patientProfile: true,
      },
      orderBy: { updatedAt: 'desc' },
      take: 40,
    });

    const filtered = patients.filter((p) => Boolean(p.patientProfile?.bhyt?.trim()));
    const verifyMap = await getPatientBhytVerificationsMap(filtered.map((p) => p.id));
    const policyDate = vietnamDateTime().date;

    const list = filtered.map((p) => {
      const verifyRecord = verifyMap.get(p.id) || null;
      const verificationStatus = resolveBhytVerificationStatus(p.patientProfile, verifyRecord);
      const benefit = getInsuranceBenefit(p.patientProfile?.insuranceGroup, policyDate);

      return {
        patientId: p.id,
        patientCode: p.patientProfile?.patientCode || `BN${p.id}`,
        name: p.fullName,
        phone: p.phone || 'Chưa cập nhật',
        bhytCode: p.patientProfile?.bhyt || '',
        registrationPlace: p.patientProfile?.insurance || '',
        groupCode: p.patientProfile?.insuranceGroup || '',
        groupLabel: benefit?.label || 'Mức hưởng BHYT tiêu chuẩn (80%)',
        coveragePercent: benefit?.coveragePercent ?? 80,
        verificationStatus,
        verifiedAt: verificationStatus === 'VERIFIED' ? verifyRecord?.verifiedAt ?? null : null,
        verifiedBy: verificationStatus === 'VERIFIED' ? verifyRecord?.verifiedBy ?? null : null,
      };
    });

    // Ưu tiên hiển thị các thẻ đang Chờ xác minh lên đầu
    list.sort((a, b) => {
      const rank = (s: string) => (s === 'PENDING' ? 0 : s === 'VERIFIED' ? 1 : 2);
      return rank(a.verificationStatus) - rank(b.verificationStatus);
    });

    return { success: true, data: list };
  } catch (error) {
    console.error('Error loading insurance verification queue:', error);
    return { success: false, data: [] };
  }
}

export async function searchPatientInsurance(query: string) {
  try {
    const cleanQuery = (query || '').trim();
    if (!cleanQuery) {
      return { success: false, message: 'Vui lòng nhập từ khóa tìm kiếm' };
    }

    const patients = await prisma.user.findMany({
      where: {
        role: 'PATIENT',
        OR: [
          { fullName: { contains: cleanQuery } },
          { phone: { contains: cleanQuery } },
          { patientProfile: { patientCode: { contains: cleanQuery } } },
          { patientProfile: { bhyt: { contains: cleanQuery } } },
        ],
      },
      include: {
        patientProfile: true,
        invoicesAsPatient: {
          where: {
            status: { in: [...UNPAID_INVOICE_STATUSES] },
            OR: [
              { appointmentId: null },
              { appointment: { status: { in: [...BILLABLE_APPOINTMENT_STATUSES] } } },
            ],
          },
          include: {
            items: true,
            appointment: { select: { bookingDate: true, status: true } },
          },
          orderBy: {
            createdAt: 'desc',
          },
          take: 1,
        },
      },
      take: 1,
    });

    if (patients.length === 0) {
      return { success: false, message: 'Không tìm thấy thông tin bệnh nhân hoặc thẻ BHYT phù hợp.' };
    }

    const patient = patients[0];
    const invoice = patient.invoicesAsPatient[0] || null;
    const policyDate = vietnamDateTime().date;

    const verifyRecord = await getPatientBhytVerification(patient.id);
    const verificationStatus = resolveBhytVerificationStatus(patient.patientProfile, verifyRecord);
    const isVerified = verificationStatus === 'VERIFIED';

    const hasBhyt = Boolean(patient.patientProfile?.bhyt?.trim());
    const benefit = getInsuranceBenefit(patient.patientProfile?.insuranceGroup, policyDate);
    const coveragePercent = hasBhyt ? (benefit?.coveragePercent ?? 80) : 0;
    const currentYear = new Date().getFullYear();
    const expiryDate = hasBhyt ? `31/12/${currentYear}` : null;

    const invoiceSnapshot = invoice ? await getInvoiceBhytSnapshot(invoice.id) : null;

    const data = {
      patient: {
        id: patient.id,
        name: patient.fullName,
        patientCode: patient.patientProfile?.patientCode || `BN${patient.id}`,
        phone: patient.phone || 'Chưa cập nhật',
        dob: patient.dob || 'Chưa cập nhật',
      },
      bhyt: {
        code: patient.patientProfile?.bhyt || '',
        registrationPlace: patient.patientProfile?.insurance || '',
        groupCode: patient.patientProfile?.insuranceGroup || '',
        groupLabel: benefit?.label || (hasBhyt ? 'Mức hưởng BHYT tiêu chuẩn (80%)' : 'Chưa xác định'),
        coveragePercent,
        expiryDate,
        hasCard: hasBhyt,
        isVerified,
        verificationStatus,
        verifiedAt: isVerified ? verifyRecord?.verifiedAt ?? null : null,
        verifiedBy: isVerified ? verifyRecord?.verifiedBy ?? null : null,
      },
      invoice: invoice
        ? {
            id: invoice.id,
            invoiceCode: invoice.invoiceCode,
            status: invoice.status,
            items: invoice.items.map((item) => ({
              id: item.id,
              name: item.name,
              price: item.price,
              quantity: item.quantity,
              total: item.total,
            })),
            totalAmount: invoice.totalAmount,
            insuranceAmount: invoice.insuranceAmount,
            finalAmount: invoice.finalAmount,
            appliedCoveragePercent:
              invoiceSnapshot?.applied
                ? invoiceSnapshot.coveragePercent
                : invoice.totalAmount > 0 && invoice.insuranceAmount > 0
                  ? Math.round((invoice.insuranceAmount / invoice.totalAmount) * 100)
                  : 0,
            bhytSource: invoiceSnapshot?.source || (invoice.insuranceAmount > 0 ? 'AUTO_VERIFIED' : 'NONE'),
          }
        : null,
    };

    return { success: true, data };
  } catch (error) {
    console.error('Error searching patient insurance:', error);
    return { success: false, message: 'Lỗi hệ thống khi tìm kiếm thông tin BHYT.' };
  }
}

/**
 * Lễ tân xác minh thẻ BHYT sau khi đối chiếu thẻ giấy / VssID / CCCD tại quầy.
 * Không tự động sửa hóa đơn cũ đã phát hành (chỉ tự động áp dụng cho các lượt khám mới về sau).
 */
export async function verifyPatientInsuranceByReceptionist(params: {
  patientId: number;
  bhytCode: string;
  registrationPlace?: string;
  groupCode?: string;
}) {
  try {
    const cleanCard = normalizeBhytCardNumber(params.bhytCode);
    if (!/^[A-Z0-9]{1,30}$/.test(cleanCard)) {
      return { success: false, message: 'Mã thẻ BHYT không hợp lệ (chỉ gồm chữ và số, tối đa 30 ký tự).' };
    }

    const policyDate = vietnamDateTime().date;
    const cleanGroup = (params.groupCode || '').trim();
    if (cleanGroup && !getInsuranceBenefit(cleanGroup, policyDate)) {
      return { success: false, message: 'Nhóm đối tượng hưởng BHYT không hợp lệ.' };
    }

    const cleanPlace = (params.registrationPlace || '').trim().slice(0, 100);
    const receptionistName = await resolveReceptionistName();

    await prisma.patientProfile.upsert({
      where: { userId: params.patientId },
      create: {
        userId: params.patientId,
        bhyt: cleanCard,
        insurance: cleanPlace || null,
        insuranceGroup: cleanGroup || null,
      },
      update: {
        bhyt: cleanCard,
        insurance: cleanPlace || null,
        insuranceGroup: cleanGroup || null,
      },
    });

    const verifiedRecord = await markPatientBhytVerified(params.patientId, {
      cardNumber: cleanCard,
      groupCode: cleanGroup,
      registrationPlace: cleanPlace,
      verifiedBy: receptionistName,
    });

    const coverage = getPatientInsuranceCoverage(
      { bhyt: cleanCard, insuranceGroup: cleanGroup || null },
      policyDate,
      { isVerified: true }
    );

    await createNotification(
      params.patientId,
      'Thẻ BHYT đã được Lễ tân xác minh',
      `Thẻ BHYT số ${cleanCard} của bạn đã được ${receptionistName} xác minh hợp lệ (mức hưởng ${coverage.coveragePercent}% — ${coverage.groupLabel}). Quyền lợi BHYT sẽ tự động áp dụng cho các lượt khám mới hoàn tất kể từ bây giờ.`,
      'SUCCESS',
      '/patient/payments/insurance'
    );

    // Đánh dấu đã xử lý (đã đọc) các thông báo chờ xác minh BHYT của chính mã thẻ này phía lễ tân
    await prisma.notification.updateMany({
      where: {
        type: 'INSURANCE',
        isRead: false,
        message: { contains: cleanCard },
      },
      data: { isRead: true },
    });

    revalidatePath('/receptionist/insurance');
    revalidatePath('/receptionist/notifications');
    revalidatePath('/receptionist/check-in');
    revalidatePath('/patient/payments/insurance');

    return {
      success: true,
      message: `Đã xác minh thẻ BHYT ${cleanCard} (mức hưởng ${coverage.coveragePercent}%).`,
      data: {
        cardNumber: cleanCard,
        registrationPlace: cleanPlace,
        groupCode: cleanGroup,
        groupLabel: coverage.groupLabel,
        coveragePercent: coverage.coveragePercent,
        verifiedAt: verifiedRecord.verifiedAt,
        verifiedBy: verifiedRecord.verifiedBy,
      },
    };
  } catch (error) {
    console.error('Error verifying patient BHYT:', error);
    return { success: false, message: 'Lỗi hệ thống khi xác minh thẻ BHYT.' };
  }
}

/**
 * Ngoại lệ có kiểm soát: chỉ Lễ tân mới có quyền áp dụng bổ sung BHYT ĐÃ XÁC MINH
 * vào 1 hóa đơn chưa thanh toán đã phát hành (ghi log đối soát đầy đủ).
 */
export async function applyVerifiedInsuranceToInvoice(params: {
  patientId: number;
  invoiceId: number;
}) {
  try {
    const [patient, invoice, verifyRecord] = await Promise.all([
      prisma.user.findUnique({
        where: { id: params.patientId },
        include: { patientProfile: true },
      }),
      prisma.invoice.findUnique({
        where: { id: params.invoiceId },
        include: { appointment: { select: { bookingDate: true, createdAt: true } } },
      }),
      getPatientBhytVerification(params.patientId),
    ]);

    if (!patient) {
      return { success: false, message: 'Không tìm thấy bệnh nhân.' };
    }
    if (!invoice || invoice.patientId !== params.patientId) {
      return { success: false, message: 'Không tìm thấy hóa đơn phù hợp của bệnh nhân.' };
    }
    if (['Đã thanh toán', 'ĐÃ THANH TOÁN', 'Đã hủy', 'Hủy'].includes(invoice.status)) {
      return { success: false, message: 'Không thể áp dụng BHYT cho hóa đơn đã thanh toán hoặc đã hủy.' };
    }

    const isVerified = isBhytVerifiedForProfile(patient.patientProfile, verifyRecord);
    if (!isVerified) {
      return {
        success: false,
        message: 'Thẻ BHYT của bệnh nhân chưa được xác minh. Vui lòng bấm "Xác minh thẻ BHYT" trước khi áp dụng vào hóa đơn.',
      };
    }

    const policyDate =
      normalizeBookingDate(invoice.appointment?.bookingDate || '') ||
      vietnamDateTime(invoice.createdAt).date;
    const coverage = getPatientInsuranceCoverage(patient.patientProfile, policyDate, {
      isVerified: true,
    });

    const discountAmount = Math.round((invoice.totalAmount * coverage.coveragePercent) / 100);
    const finalAmount = Math.max(0, invoice.totalAmount - discountAmount);
    const receptionistName = await resolveReceptionistName();

    await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        insuranceAmount: discountAmount,
        finalAmount,
      },
    });

    await saveInvoiceBhytSnapshot(invoice.id, {
      applied: coverage.coveragePercent > 0,
      cardNumber: normalizeBhytCardNumber(patient.patientProfile?.bhyt) || null,
      groupCode: patient.patientProfile?.insuranceGroup || null,
      coveragePercent: coverage.coveragePercent,
      groupLabel: coverage.groupLabel,
      lockedAt: new Date().toISOString(),
      source: 'RECEPTIONIST_OVERRIDE',
      approvedBy: receptionistName,
    });

    await prisma.systemLog.create({
      data: {
        action: `Áp dụng bổ sung BHYT (${coverage.coveragePercent}% = -${discountAmount.toLocaleString('vi-VN')}đ) cho hóa đơn ${invoice.invoiceCode}`,
        user: receptionistName,
      },
    });

    await createNotification(
      params.patientId,
      'Đã áp dụng BHYT bổ sung cho hóa đơn',
      `${receptionistName} đã áp dụng thẻ BHYT đã xác minh (${coverage.coveragePercent}%) cho hóa đơn ${invoice.invoiceCode}. BHYT chi trả: -${discountAmount.toLocaleString('vi-VN')} ₫. Số tiền còn phải thanh toán: ${finalAmount.toLocaleString('vi-VN')} ₫.`,
      'PAYMENT',
      `/patient/payments/invoices/details?id=${invoice.invoiceCode}`
    );

    revalidatePath('/receptionist/insurance');
    revalidatePath('/receptionist/fee');
    revalidatePath('/receptionist/invoices');
    revalidatePath('/patient/payments/invoices/pending');
    revalidatePath('/patient/payments/history');

    return {
      success: true,
      message: `Đã áp dụng BHYT (${coverage.coveragePercent}%) vào hóa đơn ${invoice.invoiceCode}.`,
      data: {
        insuranceAmount: discountAmount,
        finalAmount,
        coveragePercent: coverage.coveragePercent,
      },
    };
  } catch (error) {
    console.error('Error applying verified insurance to invoice:', error);
    return { success: false, message: 'Lỗi hệ thống khi áp dụng BHYT vào hóa đơn.' };
  }
}
