import prisma from '@/lib/prisma';
import { normalizeBookingDate, vietnamDateTime } from '@/lib/booking-utils';
import { getInsuranceBenefit } from '@/lib/insurance-benefits';
import { generateUniqueInvoiceCode, withUniqueCodeRetry } from '@/lib/code-generator';
import {
  AWAITING_CONFIRMATION_INVOICE_STATUS,
  buildOverdueInvoiceNotificationMessage,
  evaluateInvoiceDueStatus,
  OVERDUE_INVOICE_NOTIFICATION_TITLE,
  OVERDUE_INVOICE_STATUS,
} from '@/lib/invoice-due';
import {
  getInvoiceBhytSnapshotsMap,
  getPatientBhytVerification,
  isBhytVerifiedForProfile,
  normalizeBhytCardNumber,
  saveInvoiceBhytSnapshot,
  type InvoiceBhytSnapshot,
} from '@/lib/insurance-verification';
import {
  normalizeDoctorNameKey,
  parseLabNotesJson,
  validateDoctorClinicalAccess,
} from '@/lib/clinical-guard';

// Các lịch hẹn bệnh nhân đã check-in (dùng cho quy trình khám lâm sàng của bác sĩ: xét nghiệm, kê đơn)
export const ARRIVED_APPOINTMENT_STATUSES = [
  'ĐÃ XÁC NHẬN',
  'ĐÃ CẤP SỐ',
  'ĐANG KHÁM',
  'HOÀN THÀNH',
] as const;

// Chỉ phát sinh & chốt hóa đơn viện phí khi bác sĩ đã xác nhận KẾT THÚC KHÁM (HOÀN THÀNH)
export const BILLABLE_APPOINTMENT_STATUSES = ['HOÀN THÀNH'] as const;

// Các trạng thái lịch bị hủy / không khám — nếu lỡ có hóa đơn chưa thanh toán cũ sẽ chuyển 'Đã hủy' (không xóa cứng)
export const CANCELLED_APPOINTMENT_STATUSES = ['CHỜ XÁC NHẬN', 'ĐÃ HỦY', 'Đã hủy', 'BỎ LƯỢT', 'QUÁ HẠN', 'Quá hạn', 'Không đến'] as const;

export const UNPAID_INVOICE_STATUSES = [
  'Chờ thanh toán',
  'Chưa thanh toán',
  'CHƯA THANH TOÁN',
  'Quá hạn',
  AWAITING_CONFIRMATION_INVOICE_STATUS,
] as const;

const EVALUATED_LAB_STATUSES = ['evaluated', 'confirmed'];
const ACTIVE_LAB_STATUSES = ['ordered', 'waiting', 'in_progress', 'has_result', 'evaluated', 'confirmed'];

interface ComputedInvoiceItem {
  name: string;
  price: number;
  quantity: number;
  total: number;
}

// Trích xuất danh sách chi tiết và giá từng hạng mục của một phiếu xét nghiệm
function extractLabItems(labTest: { testName: string; testsDetail: unknown; notes: string | null }): ComputedInvoiceItem[] {
  const rawDetails = Array.isArray(labTest.testsDetail) ? labTest.testsDetail : null;
  if (rawDetails && rawDetails.length > 0) {
    return rawDetails.map((detail: any) => {
      const price = Number(detail?.price) || 0;
      return {
        name: `Xét nghiệm: ${detail?.name || labTest.testName}`,
        price,
        quantity: 1,
        total: price,
      };
    });
  }

  if (labTest.notes) {
    try {
      const parsed = JSON.parse(labTest.notes);
      if (Array.isArray(parsed.testsDetail) && parsed.testsDetail.length > 0) {
        return parsed.testsDetail.map((detail: any) => {
          const price = Number(detail?.price) || 0;
          return {
            name: `Xét nghiệm: ${detail?.name || labTest.testName}`,
            price,
            quantity: 1,
            total: price,
          };
        });
      }
      if (Number(parsed.totalPrice) > 0) {
        const price = Number(parsed.totalPrice);
        return [{ name: `Xét nghiệm: ${labTest.testName}`, price, quantity: 1, total: price }];
      }
    } catch {
      // Bỏ qua nếu notes không phải JSON
    }
  }

  return [{ name: `Xét nghiệm: ${labTest.testName}`, price: 150000, quantity: 1, total: 150000 }];
}

// Tính mức hưởng BHYT (%) dựa trên thẻ BHYT, nhóm đối tượng và trạng thái ĐÃ ĐƯỢC LỄ TÂN XÁC MINH
export function getPatientInsuranceCoverage(
  patientProfile: { bhyt?: string | null; insuranceGroup?: string | null } | null | undefined,
  policyDate: string,
  options?: { isVerified?: boolean }
) {
  const hasBhyt = Boolean(patientProfile?.bhyt?.trim());
  const benefit = getInsuranceBenefit(patientProfile?.insuranceGroup, policyDate);
  const groupLabel = benefit?.label || (hasBhyt ? 'Mức hưởng BHYT tiêu chuẩn (80%)' : '');

  if (!hasBhyt) {
    return { hasBhyt: false, isVerified: false, coveragePercent: 0, groupLabel: '' };
  }

  // Mặc định KHÔNG tự động trừ tiền BHYT nếu thẻ chưa được Lễ tân xác minh tại quầy
  if (!options?.isVerified) {
    return {
      hasBhyt: true,
      isVerified: false,
      coveragePercent: 0,
      groupLabel: groupLabel ? `${groupLabel} (Chờ lễ tân xác minh)` : 'Chờ lễ tân xác minh',
    };
  }

  if (benefit) {
    return {
      hasBhyt: true,
      isVerified: true,
      coveragePercent: benefit.coveragePercent,
      groupLabel: benefit.label,
    };
  }

  // Mặc định 80% theo mức cơ bản Luật BHYT nếu thẻ đã xác minh nhưng chưa chọn nhóm đối tượng cụ thể
  return {
    hasBhyt: true,
    isVerified: true,
    coveragePercent: 80,
    groupLabel: 'Mức hưởng BHYT tiêu chuẩn (80%)',
  };
}

function calendarDateDiffDays(laterIso: string, earlierIso: string): number {
  const [y1, m1, d1] = laterIso.split('-').map(Number);
  const [y2, m2, d2] = earlierIso.split('-').map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return Number.POSITIVE_INFINITY;
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t1 - t2) / 86_400_000);
}

// Gắn từng phiếu xét nghiệm / đơn thuốc vào đúng lịch hẹn CỦA CÙNG BÁC SĨ trong cùng lượt khám.
// Tuyệt đối không gộp dịch vụ của bác sĩ này sang hóa đơn bác sĩ khác hoặc lịch khám của ngày cũ.
export function assignRecordToAppointment(
  record: {
    createdAt?: Date;
    date?: Date;
    doctorId?: number | null;
    doctorName?: string | null;
    appointmentId?: number | null;
  },
  candidateAppointments: Array<{
    id: number;
    doctorId: number;
    bookingDate: string;
    createdAt: Date;
    doctor?: { fullName?: string | null } | null;
  }>
): number | null {
  if (candidateAppointments.length === 0) return null;

  // 1. Nếu bản ghi đã gắn cứng appointmentId -> chỉ khớp đúng lịch đó, không đổ sang lịch khác
  if (record.appointmentId && Number.isSafeInteger(record.appointmentId) && record.appointmentId > 0) {
    const exactById = candidateAppointments.find((apt) => apt.id === record.appointmentId);
    return exactById ? exactById.id : null;
  }

  // 2. Thu hẹp phạm vi về đúng bác sĩ tạo phiếu xét nghiệm / đơn thuốc
  let scopedCandidates = candidateAppointments;
  if (record.doctorId && Number.isSafeInteger(record.doctorId) && record.doctorId > 0) {
    scopedCandidates = candidateAppointments.filter((apt) => apt.doctorId === record.doctorId);
  } else if (record.doctorName && record.doctorName.trim()) {
    const targetDoctorKey = normalizeDoctorNameKey(record.doctorName);
    if (targetDoctorKey) {
      scopedCandidates = candidateAppointments.filter(
        (apt) => normalizeDoctorNameKey(apt.doctor?.fullName) === targetDoctorKey
      );
    }
  }

  if (scopedCandidates.length === 0) return null;

  const recordDateObj = record.date || record.createdAt || new Date();
  const recordDate = vietnamDateTime(recordDateObj).date;

  // 3. Ưu tiên khớp đúng ngày khám (hoặc ngày đặt) của cùng bác sĩ
  const sameDayMatches = scopedCandidates.filter((apt) => {
    const normalizedBooking = normalizeBookingDate(apt.bookingDate);
    const createdDate = vietnamDateTime(apt.createdAt).date;
    return normalizedBooking === recordDate || createdDate === recordDate;
  });

  if (sameDayMatches.length > 0) {
    const sortedSameDay = [...sameDayMatches].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
    );
    const priorSameDay = sortedSameDay.find(
      (apt) => apt.createdAt.getTime() <= recordDateObj.getTime()
    );
    return (priorSameDay || sortedSameDay[sortedSameDay.length - 1]).id;
  }

  // 4. Trường hợp đặc biệt: kết quả xét nghiệm / đơn thuốc được chốt sáng hôm sau của lượt khám hôm qua (tối đa 1 ngày)
  const nextDayGraceMatches = scopedCandidates
    .filter((apt) => {
      const normalizedBooking = normalizeBookingDate(apt.bookingDate);
      if (!normalizedBooking) return false;
      const diff = calendarDateDiffDays(recordDate, normalizedBooking);
      return diff === 1 && apt.createdAt.getTime() <= recordDateObj.getTime();
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  if (nextDayGraceMatches.length > 0) {
    return nextDayGraceMatches[0].id;
  }

  return null;
}

// Đồng bộ hóa đơn của bệnh nhân:
// 1. Chỉ tạo & chốt hóa đơn khi Bác sĩ đã xác nhận KẾT THÚC KHÁM (HOÀN THÀNH).
// 2. Nếu lịch bị hủy / bỏ lượt trước khi khám mà từng có hóa đơn chưa thanh toán cũ -> chuyển sang 'Đã hủy' (không xóa cứng).
// 3. Chỉ tự động áp dụng BHYT khi thẻ đã được Lễ tân xác minh, và KHÓA mức hưởng BHYT ngay lúc phát hành hóa đơn (cấm hồi tố).
export async function syncPatientInvoices(
  patientId: number,
  options?: { db?: typeof prisma; now?: Date }
) {
  const db = options?.db ?? prisma;
  const now = options?.now ?? new Date();

  const patient = await db.user.findUnique({
    where: { id: patientId },
    include: {
      patientProfile: true,
      appointmentsAsPatient: {
        include: {
          doctor: { include: { doctorProfile: true } },
          invoice: true,
        },
        orderBy: { createdAt: 'desc' },
      },
      labTests: { orderBy: { date: 'desc' } },
      prescriptions: {
        include: { items: true },
        orderBy: { createdAt: 'desc' },
      },
    },
  });

  if (!patient) return null;

  // Chuyển trạng thái 'Đã hủy' (soft-cancel, không xóa cứng mất lịch sử) cho các hóa đơn chưa thanh toán thuộc lịch đã hủy / bỏ lượt
  const cancelledInvoiceIds = patient.appointmentsAsPatient
    .filter(
      (apt) =>
        apt.invoice &&
        (CANCELLED_APPOINTMENT_STATUSES as readonly string[]).includes(apt.status) &&
        (UNPAID_INVOICE_STATUSES as readonly string[]).includes(apt.invoice.status)
    )
    .map((apt) => apt.invoice!.id);

  if (cancelledInvoiceIds.length > 0) {
    await db.invoice.updateMany({
      where: { id: { in: cancelledInvoiceIds } },
      data: { status: 'Đã hủy' },
    });
  }

  const billableAppointments = patient.appointmentsAsPatient.filter((apt) =>
    (BILLABLE_APPOINTMENT_STATUSES as readonly string[]).includes(apt.status)
  );

  if (billableAppointments.length === 0) {
    await syncOverdueInvoicesAndNotify({ patientId, db, now });
    return null;
  }

  // Kiểm tra trạng thái xác minh BHYT của bệnh nhân (do Lễ tân xác minh)
  const bhytVerification = await getPatientBhytVerification(patientId, db);
  const isBhytVerified = isBhytVerifiedForProfile(patient.patientProfile, bhytVerification);

  // Đọc snapshot BHYT đã khóa của các hóa đơn hiện có (cấm bệnh nhân tự sửa thẻ để hồi tố)
  const existingInvoiceIds = billableAppointments
    .map((apt) => apt.invoice?.id)
    .filter((id): id is number => typeof id === 'number');
  const existingSnapshotMap = await getInvoiceBhytSnapshotsMap(existingInvoiceIds, db);

  // Chỉ tính phí xét nghiệm đã có kết quả / đã được bác sĩ đánh giá
  const evaluatedLabTests = patient.labTests.filter((test) =>
    EVALUATED_LAB_STATUSES.includes(test.statusType)
  );
  // Chỉ tính tiền thuốc cho đơn thuốc đã phát hành (không tính bản nháp / đã hủy)
  const publishedPrescriptions = patient.prescriptions.filter(
    (p) => p.status !== 'Nháp' && p.status !== 'Đã hủy'
  );

  const labMap = new Map<number, typeof evaluatedLabTests>();
  for (const test of evaluatedLabTests) {
    const notesData = parseLabNotesJson(test.notes);
    const aptId = assignRecordToAppointment(
      {
        date: test.date,
        doctorId: typeof notesData?.doctorId === 'number' ? notesData.doctorId : null,
        doctorName: test.doctorName,
        appointmentId: typeof notesData?.appointmentId === 'number' ? notesData.appointmentId : null,
      },
      billableAppointments
    );
    if (aptId) {
      const list = labMap.get(aptId) || [];
      list.push(test);
      labMap.set(aptId, list);
    }
  }

  const prescriptionMap = new Map<number, typeof publishedPrescriptions>();
  for (const prescription of publishedPrescriptions) {
    const aptId = assignRecordToAppointment(
      {
        createdAt: prescription.createdAt,
        doctorId: prescription.doctorId,
      },
      billableAppointments
    );
    if (aptId) {
      const list = prescriptionMap.get(aptId) || [];
      list.push(prescription);
      prescriptionMap.set(aptId, list);
    }
  }

  let latestSyncedInvoice: {
    invoiceCode: string;
    totalAmount: number;
    insuranceAmount: number;
    finalAmount: number;
    coveragePercent: number;
  } | null = null;

  for (const apt of billableAppointments) {
    // Không ghi đè hóa đơn đã thanh toán xong hoặc đã hủy
    if (
      apt.invoice &&
      ['Đã thanh toán', 'ĐÃ THANH TOÁN', 'Đã hủy', 'Hủy'].includes(apt.invoice.status)
    ) {
      continue;
    }

    const items: ComputedInvoiceItem[] = [];

    // 1. Phí khám chuyên khoa (chỉ phát sinh khi bác sĩ đã hoàn tất buổi khám)
    const consultationFee = apt.doctor.doctorProfile?.price || 150000;
    items.push({
      name: `Khám chuyên khoa (${apt.specialty})`,
      price: consultationFee,
      quantity: 1,
      total: consultationFee,
    });

    // 2. Cộng chi phí các xét nghiệm đã có kết quả & được bác sĩ đánh giá
    const aptLabTests = labMap.get(apt.id) || [];
    for (const test of aptLabTests) {
      items.push(...extractLabItems(test));
    }

    // 3. Cộng tiền thuốc từ các đơn thuốc đã phát hành
    const aptPrescriptions = prescriptionMap.get(apt.id) || [];
    for (const prescription of aptPrescriptions) {
      for (const med of prescription.items) {
        const unitPrice = med.price || 0;
        const quantity = Math.max(1, parseInt(med.remaining, 10) || 1);
        const total = unitPrice * quantity;
        items.push({
          name: `Thuốc: ${med.medicationName}${med.dosage ? ` (${med.dosage})` : ''}`,
          price: unitPrice,
          quantity,
          total,
        });
      }
    }

    // 4. Gộp tổng chi phí & áp dụng mức hưởng BHYT đã khóa (nếu hóa đơn đã tồn tại) hoặc BHYT đã xác minh (nếu tạo mới)
    const totalAmount = items.reduce((sum, item) => sum + item.total, 0);
    const policyDate = normalizeBookingDate(apt.bookingDate) || vietnamDateTime(apt.createdAt).date;

    let appliedCoveragePercent = 0;
    let snapshotToSave: InvoiceBhytSnapshot | null = null;

    if (apt.invoice) {
      const lockedSnapshot = existingSnapshotMap.get(apt.invoice.id);
      if (lockedSnapshot) {
        // Giữ nguyên mức BHYT đã chốt cho hóa đơn này — bệnh nhân tự sửa hồ sơ BHYT sau đó không thể hồi tố
        appliedCoveragePercent = lockedSnapshot.applied ? lockedSnapshot.coveragePercent : 0;
      } else {
        // Hóa đơn cũ trước khi có cơ chế khóa: suy ra và đóng băng theo đúng tỷ lệ đang ghi trên hóa đơn
        const inferredPercent =
          apt.invoice.totalAmount > 0 && apt.invoice.insuranceAmount > 0
            ? Math.min(100, Math.round((apt.invoice.insuranceAmount / apt.invoice.totalAmount) * 100))
            : 0;
        appliedCoveragePercent = inferredPercent;
        snapshotToSave = {
          applied: inferredPercent > 0,
          cardNumber: inferredPercent > 0 ? normalizeBhytCardNumber(patient.patientProfile?.bhyt) || null : null,
          groupCode: inferredPercent > 0 ? patient.patientProfile?.insuranceGroup || null : null,
          coveragePercent: inferredPercent,
          groupLabel: inferredPercent > 0 ? `BHYT đã áp dụng (${inferredPercent}%)` : '',
          lockedAt: now.toISOString(),
          source: inferredPercent > 0 ? 'AUTO_VERIFIED' : 'NONE',
          approvedBy: null,
        };
      }
    } else {
      const insurance = getPatientInsuranceCoverage(patient.patientProfile, policyDate, {
        isVerified: isBhytVerified,
      });
      appliedCoveragePercent = insurance.coveragePercent;
      snapshotToSave = {
        applied: insurance.coveragePercent > 0,
        cardNumber: insurance.coveragePercent > 0 ? normalizeBhytCardNumber(patient.patientProfile?.bhyt) || null : null,
        groupCode: insurance.coveragePercent > 0 ? patient.patientProfile?.insuranceGroup || null : null,
        coveragePercent: insurance.coveragePercent,
        groupLabel: insurance.groupLabel,
        lockedAt: now.toISOString(),
        source: insurance.coveragePercent > 0 ? 'AUTO_VERIFIED' : 'NONE',
        approvedBy: insurance.coveragePercent > 0 ? bhytVerification?.verifiedBy || 'Lễ tân' : null,
      };
    }

    const insuranceAmount =
      appliedCoveragePercent > 0 ? Math.round((totalAmount * appliedCoveragePercent) / 100) : 0;
    const finalAmount = Math.max(0, totalAmount - insuranceAmount);
    let invoiceCode = apt.invoice?.invoiceCode || `HD${apt.id.toString().padStart(3, '0')}`;
    let persistedInvoiceId = apt.invoice?.id ?? null;

    if (apt.invoice) {
      const dueEval = evaluateInvoiceDueStatus(apt.invoice.createdAt, apt.invoice.status, now);
      await db.$transaction(async (tx) => {
        await tx.invoiceItem.deleteMany({ where: { invoiceId: apt.invoice!.id } });
        await tx.invoice.update({
          where: { id: apt.invoice!.id },
          data: {
            totalAmount,
            insuranceAmount,
            finalAmount,
            status: dueEval.effectiveStatus,
            items: { create: items },
          },
        });
      });
    } else {
      const created = await withUniqueCodeRetry(
        (attempt) => generateUniqueInvoiceCode(db, apt.id, attempt),
        async (code) => {
          const inv = await db.invoice.create({
            data: {
              invoiceCode: code,
              appointmentId: apt.id,
              patientId: patient.id,
              doctorId: apt.doctorId,
              totalAmount,
              insuranceAmount,
              finalAmount,
              status: 'Chờ thanh toán',
              items: { create: items },
            },
            select: { id: true, invoiceCode: true },
          });
          return inv;
        },
        'invoiceCode'
      );
      invoiceCode = created.invoiceCode;
      persistedInvoiceId = created.id;
    }

    if (persistedInvoiceId && snapshotToSave) {
      await saveInvoiceBhytSnapshot(persistedInvoiceId, snapshotToSave, db);
    }

    if (!latestSyncedInvoice) {
      latestSyncedInvoice = {
        invoiceCode,
        totalAmount,
        insuranceAmount,
        finalAmount,
        coveragePercent: appliedCoveragePercent,
      };
    }
  }

  // Đồng bộ trạng thái "Quá hạn" (> 3 ngày kể từ lúc tạo hóa đơn) và gửi thông báo 1 lần cho bệnh nhân
  await syncOverdueInvoicesAndNotify({ patientId, db, now });

  return latestSyncedInvoice;
}

/**
 * Quét các hóa đơn chưa thanh toán quá hạn tối đa 3 ngày kể từ lúc tạo,
 * cập nhật trạng thái sang "Quá hạn" trong DB và gửi thông báo cho bệnh nhân (không gửi trùng lặp).
 */
export async function syncOverdueInvoicesAndNotify(options?: {
  patientId?: number;
  now?: Date;
  db?: typeof prisma;
}): Promise<{ markedOverdueIds: number[]; notifiedInvoiceCodes: string[] }> {
  const db = options?.db ?? prisma;
  const now = options?.now ?? new Date();

  const unpaidInvoices = await db.invoice.findMany({
    where: {
      ...(options?.patientId ? { patientId: options.patientId } : {}),
      status: { in: [...UNPAID_INVOICE_STATUSES] },
      OR: [
        { appointmentId: null },
        { appointment: { status: { in: [...BILLABLE_APPOINTMENT_STATUSES] } } },
      ],
    },
    select: {
      id: true,
      invoiceCode: true,
      patientId: true,
      finalAmount: true,
      status: true,
      createdAt: true,
    },
  });

  const overdueItems = unpaidInvoices
    .map((inv) => ({
      invoice: inv,
      dueEval: evaluateInvoiceDueStatus(inv.createdAt, inv.status, now),
    }))
    .filter((entry) => entry.dueEval.isOverdue);

  if (overdueItems.length === 0) {
    return { markedOverdueIds: [], notifiedInvoiceCodes: [] };
  }

  const idsToMarkOverdue = overdueItems
    .filter(
      (entry) =>
        entry.invoice.status !== OVERDUE_INVOICE_STATUS &&
        entry.invoice.status !== AWAITING_CONFIRMATION_INVOICE_STATUS
    )
    .map((entry) => entry.invoice.id);

  if (idsToMarkOverdue.length > 0) {
    await db.invoice.updateMany({
      where: { id: { in: idsToMarkOverdue } },
      data: { status: OVERDUE_INVOICE_STATUS },
    });
  }

  const patientIds = Array.from(new Set(overdueItems.map((entry) => entry.invoice.patientId)));
  const existingNotifs = await db.notification.findMany({
    where: {
      userId: { in: patientIds },
      title: OVERDUE_INVOICE_NOTIFICATION_TITLE,
    },
    select: { userId: true, message: true },
  });

  const notifiedInvoiceCodes: string[] = [];
  for (const { invoice, dueEval } of overdueItems) {
    const alreadyNotified = existingNotifs.some(
      (n) => n.userId === invoice.patientId && n.message.includes(invoice.invoiceCode)
    );
    if (alreadyNotified) continue;

    await db.notification.create({
      data: {
        userId: invoice.patientId,
        title: OVERDUE_INVOICE_NOTIFICATION_TITLE,
        message: buildOverdueInvoiceNotificationMessage({
          invoiceCode: invoice.invoiceCode,
          finalAmount: invoice.finalAmount,
          issuedDate: dueEval.issuedDate,
          dueDateTime: dueEval.dueDateTime,
        }),
        type: 'WARNING',
        link: `/patient/payments/invoices/details?id=${invoice.invoiceCode}`,
      },
    });
    notifiedInvoiceCodes.push(invoice.invoiceCode);
  }

  return { markedOverdueIds: idsToMarkOverdue, notifiedInvoiceCodes };
}

// Kiểm tra tiến độ quy trình khám của bệnh nhân theo ĐÚNG BÁC SĨ đang thao tác (Check-in → Chỉ định XN → Kết quả XN)
export async function getPatientClinicalWorkflowStatus(
  patientId: number,
  options?: {
    doctorId?: number | null;
    appointmentId?: number | null;
    db?: typeof prisma;
    now?: Date;
  }
) {
  const db = options?.db ?? prisma;
  const now = options?.now ?? new Date();
  const doctorId =
    options?.doctorId && Number.isSafeInteger(options.doctorId) && options.doctorId > 0
      ? options.doctorId
      : null;

  if (doctorId) {
    const [access, labTests] = await Promise.all([
      validateDoctorClinicalAccess({
        patientId,
        doctorId,
        appointmentId: options?.appointmentId,
        action: 'prescription',
        allowTodayUnpaidCompleted: true,
        db,
        now,
      }),
      db.labTest.findMany({
        where: { patientId },
        orderBy: { date: 'desc' },
        select: { id: true, testName: true, statusType: true, date: true, doctorName: true, notes: true },
      }),
    ]);

    const activeAppointment = access.allowed ? access.appointment : null;
    const hasCheckedIn = Boolean(activeAppointment);

    const relevantLabTests = activeAppointment
      ? labTests.filter((test) => {
          if (!ACTIVE_LAB_STATUSES.includes(test.statusType)) return false;
          const notesData = parseLabNotesJson(test.notes);
          const assignedAptId = assignRecordToAppointment(
            {
              date: test.date,
              doctorId: typeof notesData?.doctorId === 'number' ? notesData.doctorId : null,
              doctorName: test.doctorName,
              appointmentId:
                typeof notesData?.appointmentId === 'number' ? notesData.appointmentId : null,
            },
            [activeAppointment]
          );
          return assignedAptId === activeAppointment.id;
        })
      : [];

    const evaluatedLabTests = relevantLabTests.filter((test) =>
      EVALUATED_LAB_STATUSES.includes(test.statusType)
    );
    const pendingLabTests = relevantLabTests.filter(
      (test) => !EVALUATED_LAB_STATUSES.includes(test.statusType)
    );

    const hasLabOrder = relevantLabTests.length > 0;
    const hasEvaluatedLabResult = evaluatedLabTests.length > 0 && pendingLabTests.length === 0;

    return {
      hasCheckedIn,
      latestArrivedAppointment: activeAppointment,
      activeAppointmentId: activeAppointment?.id ?? null,
      hasLabOrder,
      hasEvaluatedLabResult,
      canPrescribe: hasCheckedIn && hasLabOrder && hasEvaluatedLabResult,
      blockedCode: access.allowed ? null : access.code ?? null,
      blockedReason: access.allowed ? null : access.message ?? null,
      pendingLabTests: pendingLabTests.map((t) => ({ id: t.id, testName: t.testName })),
      evaluatedLabTests: evaluatedLabTests.map((t) => ({ id: t.id, testName: t.testName })),
    };
  }

  // Fallback khi không truyền doctorId (chỉ giữ tương thích ngược)
  const [arrivedAppointments, labTests] = await Promise.all([
    db.appointment.findMany({
      where: {
        patientId,
        status: { in: [...ARRIVED_APPOINTMENT_STATUSES] },
      },
      include: { doctor: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    db.labTest.findMany({
      where: { patientId },
      orderBy: { date: 'desc' },
      select: { id: true, testName: true, statusType: true, date: true, doctorName: true, notes: true },
    }),
  ]);

  const latestArrivedAppointment = arrivedAppointments[0] || null;
  const hasCheckedIn = Boolean(latestArrivedAppointment);

  const relevantLabTests = latestArrivedAppointment
    ? labTests.filter((test) => {
        if (!ACTIVE_LAB_STATUSES.includes(test.statusType)) return false;
        const notesData = parseLabNotesJson(test.notes);
        const assignedAptId = assignRecordToAppointment(
          {
            date: test.date,
            doctorId: typeof notesData?.doctorId === 'number' ? notesData.doctorId : null,
            doctorName: test.doctorName,
            appointmentId:
              typeof notesData?.appointmentId === 'number' ? notesData.appointmentId : null,
          },
          arrivedAppointments
        );
        return assignedAptId === latestArrivedAppointment.id;
      })
    : [];

  const evaluatedLabTests = relevantLabTests.filter((test) =>
    EVALUATED_LAB_STATUSES.includes(test.statusType)
  );
  const pendingLabTests = relevantLabTests.filter(
    (test) => !EVALUATED_LAB_STATUSES.includes(test.statusType)
  );

  const hasLabOrder = relevantLabTests.length > 0;
  const hasEvaluatedLabResult = evaluatedLabTests.length > 0 && pendingLabTests.length === 0;

  return {
    hasCheckedIn,
    latestArrivedAppointment,
    activeAppointmentId: latestArrivedAppointment?.id ?? null,
    hasLabOrder,
    hasEvaluatedLabResult,
    canPrescribe: hasCheckedIn && hasLabOrder && hasEvaluatedLabResult,
    blockedCode: hasCheckedIn ? null : 'NO_ACTIVE_APPOINTMENT',
    blockedReason: hasCheckedIn ? null : 'Bệnh nhân chưa được lễ tân xác nhận đến (Check-in).',
    pendingLabTests: pendingLabTests.map((t) => ({ id: t.id, testName: t.testName })),
    evaluatedLabTests: evaluatedLabTests.map((t) => ({ id: t.id, testName: t.testName })),
  };
}
