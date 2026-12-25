import prisma from '@/lib/prisma';
import { normalizeBookingDate, vietnamDateTime } from '@/lib/booking-utils';
import { getInsuranceBenefit } from '@/lib/insurance-benefits';
import { generateUniqueInvoiceCode, withUniqueCodeRetry } from '@/lib/code-generator';

// Chỉ các lịch hẹn đã được lễ tân xác nhận bệnh nhân đến mới phát sinh chi phí và hóa đơn
export const ARRIVED_APPOINTMENT_STATUSES = [
  'ĐÃ XÁC NHẬN',
  'ĐÃ CẤP SỐ',
  'ĐANG KHÁM',
  'HOÀN THÀNH',
] as const;

export const UNPAID_INVOICE_STATUSES = [
  'Chờ thanh toán',
  'Chưa thanh toán',
  'CHƯA THANH TOÁN',
  'Quá hạn',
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

// Tính mức hưởng BHYT (%) dựa trên thẻ BHYT và nhóm đối tượng tham gia
export function getPatientInsuranceCoverage(
  patientProfile: { bhyt?: string | null; insuranceGroup?: string | null } | null | undefined,
  policyDate: string
) {
  const hasBhyt = Boolean(patientProfile?.bhyt?.trim());
  if (!hasBhyt) {
    return { hasBhyt: false, coveragePercent: 0, groupLabel: '' };
  }

  const benefit = getInsuranceBenefit(patientProfile?.insuranceGroup, policyDate);
  if (benefit) {
    return {
      hasBhyt: true,
      coveragePercent: benefit.coveragePercent,
      groupLabel: benefit.label,
    };
  }

  // Mặc định 80% theo mức cơ bản Luật BHYT nếu đã có mã thẻ nhưng chưa chọn nhóm đối tượng
  return {
    hasBhyt: true,
    coveragePercent: 80,
    groupLabel: 'Mức hưởng BHYT tiêu chuẩn (80%)',
  };
}

// Gắn từng phiếu xét nghiệm / đơn thuốc vào đúng lịch hẹn đã check-in gần nhất hoặc cùng ngày
function assignRecordToAppointment<T extends { createdAt?: Date; date?: Date }>(
  record: T,
  arrivedAppointments: Array<{ id: number; bookingDate: string; createdAt: Date }>
): number | null {
  if (arrivedAppointments.length === 0) return null;

  const recordDateObj = record.date || record.createdAt || new Date();
  const recordDate = vietnamDateTime(recordDateObj).date;

  // Ưu tiên khớp đúng ngày khám hoặc ngày đặt của lịch hẹn
  const exactMatch = arrivedAppointments.find((apt) => {
    const normalizedBooking = normalizeBookingDate(apt.bookingDate);
    const createdDate = vietnamDateTime(apt.createdAt).date;
    return normalizedBooking === recordDate || createdDate === recordDate;
  });
  if (exactMatch) return exactMatch.id;

  // Nếu khác ngày (VD: đặt hôm trước, khám/kết quả hôm sau), gắn vào lịch hẹn đã đến gần nhất trước thời điểm đó
  const prior = [...arrivedAppointments]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .find((apt) => apt.createdAt.getTime() <= recordDateObj.getTime());

  return prior ? prior.id : arrivedAppointments[0].id;
}

// Đồng bộ hóa đơn của bệnh nhân: chỉ tạo/cập nhật cho lịch hẹn lễ tân đã xác nhận đến
export async function syncPatientInvoices(patientId: number) {
  const patient = await prisma.user.findUnique({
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

  // Xóa các hóa đơn chưa thanh toán bị tạo sớm cho lịch hẹn chưa được lễ tân check-in hoặc đã hủy
  const prematureInvoiceIds = patient.appointmentsAsPatient
    .filter(
      (apt) =>
        apt.invoice &&
        !(ARRIVED_APPOINTMENT_STATUSES as readonly string[]).includes(apt.status) &&
        apt.invoice.status !== 'Đã thanh toán'
    )
    .map((apt) => apt.invoice!.id);

  if (prematureInvoiceIds.length > 0) {
    await prisma.invoice.deleteMany({
      where: { id: { in: prematureInvoiceIds } },
    });
  }

  const arrivedAppointments = patient.appointmentsAsPatient.filter((apt) =>
    (ARRIVED_APPOINTMENT_STATUSES as readonly string[]).includes(apt.status)
  );

  if (arrivedAppointments.length === 0) return null;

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
    const aptId = assignRecordToAppointment({ date: test.date }, arrivedAppointments);
    if (aptId) {
      const list = labMap.get(aptId) || [];
      list.push(test);
      labMap.set(aptId, list);
    }
  }

  const prescriptionMap = new Map<number, typeof publishedPrescriptions>();
  for (const prescription of publishedPrescriptions) {
    const aptId = assignRecordToAppointment({ createdAt: prescription.createdAt }, arrivedAppointments);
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

  for (const apt of arrivedAppointments) {
    // Không ghi đè hóa đơn đã thanh toán xong
    if (apt.invoice && apt.invoice.status === 'Đã thanh toán') {
      continue;
    }

    const items: ComputedInvoiceItem[] = [];

    // 1. Phí khám chuyên khoa (phát sinh sau khi lễ tân xác nhận bệnh nhân đã đến)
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

    // 4. Gộp tổng chi phí và đối chiếu BHYT để ra số tiền cuối cùng của bệnh nhân
    const totalAmount = items.reduce((sum, item) => sum + item.total, 0);
    const policyDate = normalizeBookingDate(apt.bookingDate) || vietnamDateTime(apt.createdAt).date;
    const insurance = getPatientInsuranceCoverage(patient.patientProfile, policyDate);
    const insuranceAmount = insurance.hasBhyt
      ? Math.round((totalAmount * insurance.coveragePercent) / 100)
      : 0;
    const finalAmount = Math.max(0, totalAmount - insuranceAmount);
    let invoiceCode = apt.invoice?.invoiceCode || `HD${apt.id.toString().padStart(3, '0')}`;

    if (apt.invoice) {
      await prisma.$transaction(async (tx) => {
        await tx.invoiceItem.deleteMany({ where: { invoiceId: apt.invoice!.id } });
        await tx.invoice.update({
          where: { id: apt.invoice!.id },
          data: {
            totalAmount,
            insuranceAmount,
            finalAmount,
            status: 'Chờ thanh toán',
            items: { create: items },
          },
        });
      });
    } else {
      invoiceCode = await withUniqueCodeRetry(
        (attempt) => generateUniqueInvoiceCode(prisma, apt.id, attempt),
        async (code) => {
          await prisma.invoice.create({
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
          });
          return code;
        },
        'invoiceCode'
      );
    }

    if (!latestSyncedInvoice) {
      latestSyncedInvoice = {
        invoiceCode,
        totalAmount,
        insuranceAmount,
        finalAmount,
        coveragePercent: insurance.coveragePercent,
      };
    }
  }

  return latestSyncedInvoice;
}

// Kiểm tra tiến độ quy trình khám của bệnh nhân (Check-in → Chỉ định XN → Kết quả XN)
export async function getPatientClinicalWorkflowStatus(patientId: number) {
  const [arrivedAppointments, labTests] = await Promise.all([
    prisma.appointment.findMany({
      where: {
        patientId,
        status: { in: [...ARRIVED_APPOINTMENT_STATUSES] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, appointmentCode: true, bookingDate: true, status: true, createdAt: true },
    }),
    prisma.labTest.findMany({
      where: { patientId },
      orderBy: { date: 'desc' },
      select: { id: true, testName: true, statusType: true, date: true },
    }),
  ]);

  const latestArrivedAppointment = arrivedAppointments[0] || null;
  const hasCheckedIn = Boolean(latestArrivedAppointment);

  // Lọc các phiếu xét nghiệm thuộc lượt khám hiện tại (hoặc gần nhất)
  const relevantLabTests = latestArrivedAppointment
    ? labTests.filter((test) => {
        if (!ACTIVE_LAB_STATUSES.includes(test.statusType)) return false;
        const assignedAptId = assignRecordToAppointment({ date: test.date }, arrivedAppointments);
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
    hasLabOrder,
    hasEvaluatedLabResult,
    canPrescribe: hasCheckedIn && hasLabOrder && hasEvaluatedLabResult,
    pendingLabTests: pendingLabTests.map((t) => ({ id: t.id, testName: t.testName })),
    evaluatedLabTests: evaluatedLabTests.map((t) => ({ id: t.id, testName: t.testName })),
  };
}
