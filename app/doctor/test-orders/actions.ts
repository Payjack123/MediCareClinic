"use server";

import prisma from "@/lib/prisma";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { createNotification } from "@/app/actions/notifications";
import { generateUniqueLabTestCode, withUniqueCodeRetry } from "@/lib/code-generator";
import {
  ACTIVE_CLINICAL_APPOINTMENT_STATUSES,
  CLOSED_INVOICE_STATUSES,
  COMPLETED_APPOINTMENT_STATUSES,
  doesLabTestBelongToDoctor,
  isActiveClinicalStatus,
  isCompletedAppointmentStatus,
  validateDoctorClinicalAccess,
} from "@/lib/clinical-guard";
import { normalizeBookingDate, vietnamDateTime } from "@/lib/booking-utils";
import { syncOverdueAppointmentsAndNotify } from "@/lib/appointment-overdue";
import { isExaminingStatus } from "@/lib/queue-rules";

function formatDobDisplay(dob: string | null | undefined): string {
  if (!dob) return "Chưa cập nhật";
  if (dob.includes("-")) {
    const parts = dob.split("-");
    if (parts.length === 3 && parts[0].length === 4) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
  }
  return dob;
}

function extractCleanReason(rawReason: string | null | undefined): string {
  let extracted = rawReason || "Khám bệnh";
  if (extracted.includes("Lý do: ")) {
    extracted = extracted.split("Lý do: ")[1].trim();
  } else if (extracted.includes("Lý do khám: ")) {
    extracted = extracted.split("Lý do khám: ")[1].trim();
  }
  return extracted || "Khám bệnh";
}

function isClosedInvoiceStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return (CLOSED_INVOICE_STATUSES as readonly string[]).includes(status.trim());
}

export async function getEligiblePatientsForTestOrder() {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get("user_id")?.value;
    if (!userIdStr) return { success: false, message: "Chưa đăng nhập" };
    const doctorId = parseInt(userIdStr, 10);
    if (!Number.isSafeInteger(doctorId) || doctorId <= 0) {
      return { success: false, message: "Phiên đăng nhập không hợp lệ" };
    }

    await syncOverdueAppointmentsAndNotify({ doctorId });

    const todayIso = vietnamDateTime().date;

    const [doctor, appointments] = await Promise.all([
      prisma.user.findUnique({
        where: { id: doctorId },
        include: {
          doctorProfile: {
            include: { specialty: true, department: true },
          },
        },
      }),
      prisma.appointment.findMany({
        where: {
          doctorId,
          status: {
            in: [
              ...ACTIVE_CLINICAL_APPOINTMENT_STATUSES,
              ...COMPLETED_APPOINTMENT_STATUSES,
            ],
          },
        },
        include: {
          patient: {
            include: { patientProfile: true },
          },
          invoice: { select: { id: true, status: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    if (!doctor) return { success: false, message: "Không tìm thấy bác sĩ" };

    // Khớp 100% điều kiện action: "lab_order" trong clinical-guard:
    // - Lượt ĐANG KHÁM / ĐÃ CẤP SỐ / ĐÃ XÁC NHẬN hôm nay (hoặc đang khám)
    // - HOẶC lượt HOÀN THÀNH đúng hôm nay chưa đóng hóa đơn (bác sĩ vừa lưu bệnh án và tiếp tục chỉ định XN)
    const eligibleAppointments = appointments.filter((apt) => {
      const normalizedDate = normalizeBookingDate(apt.bookingDate);
      if (isActiveClinicalStatus(apt.status)) {
        if (isExaminingStatus(apt.status)) return true;
        return !normalizedDate || normalizedDate === todayIso;
      }
      if (isCompletedAppointmentStatus(apt.status)) {
        if (normalizedDate !== todayIso) return false;
        if (isClosedInvoiceStatus(apt.invoice?.status)) return false;
        return true;
      }
      return false;
    });

    const patientIds = [...new Set(eligibleAppointments.map((a) => a.patientId))];
    const otherActiveExams =
      patientIds.length > 0
        ? await prisma.appointment.findMany({
            where: {
              patientId: { in: patientIds },
              doctorId: { not: doctorId },
              status: { in: ["ĐANG KHÁM", "Đang khám"] },
            },
            include: {
              doctor: { select: { fullName: true } },
            },
          })
        : [];

    const blockedByOtherDoctorMap = new Map<number, string>();
    for (const other of otherActiveExams) {
      const otherName = (other.doctor?.fullName || "bác sĩ khác").replace(/^BS\.?\s*/i, "").trim();
      blockedByOtherDoctorMap.set(
        other.patientId,
        `Bệnh nhân hiện đang được BS. ${otherName} khám${other.appointmentCode ? ` (${other.appointmentCode})` : ""}.`
      );
    }

    const statusRank = (status: string) => {
      if (isExaminingStatus(status)) return 0;
      if (status === "ĐÃ CẤP SỐ") return 1;
      if (status === "ĐÃ XÁC NHẬN") return 2;
      return 3;
    };

    const sortedAppointments = [...eligibleAppointments].sort((a, b) => {
      const diff = statusRank(a.status) - statusRank(b.status);
      if (diff !== 0) return diff;
      return a.bookingTime.localeCompare(b.bookingTime);
    });

    // Mỗi bệnh nhân chỉ hiển thị lượt khám ưu tiên cao nhất hiện tại của bác sĩ
    const seenPatients = new Set<number>();
    const candidates = [];

    for (const apt of sortedAppointments) {
      if (seenPatients.has(apt.patientId)) continue;
      seenPatients.add(apt.patientId);

      const otherBlockedReason = blockedByOtherDoctorMap.get(apt.patientId) || null;
      const statusLabel = isExaminingStatus(apt.status)
        ? "Đang khám"
        : isCompletedAppointmentStatus(apt.status)
          ? "Đã khám (chờ thanh toán)"
          : "Đã check-in";

      candidates.push({
        appointmentId: apt.id,
        appointmentCode: apt.appointmentCode || `LH-${apt.id}`,
        bookingDate: apt.bookingDate,
        bookingTime: apt.bookingTime,
        status: statusLabel,
        rawStatus: apt.status,
        reason: extractCleanReason(apt.reason),
        patientId: apt.patientId,
        patientCode:
          apt.patient.patientProfile?.patientCode ||
          `BN${apt.patientId.toString().padStart(4, "0")}`,
        patientName: apt.patient.fullName,
        gender: apt.patient.gender || "Nam",
        dob: formatDobDisplay(apt.patient.dob),
        phone: apt.patient.phone || "Chưa cập nhật",
        cccd: apt.patient.patientProfile?.cccd || "Chưa cập nhật",
        address: apt.patient.address || "Chưa cập nhật",
        avatar: apt.patient.avatar || null,
        canSelect: !otherBlockedReason,
        blockReason: otherBlockedReason,
      });
    }

    return {
      success: true,
      data: {
        doctor: {
          name: doctor.fullName,
          specialty:
            doctor.doctorProfile?.specialty?.name ||
            doctor.doctorProfile?.department?.name ||
            null,
        },
        candidates,
      },
    };
  } catch (error) {
    console.error("Lỗi lấy danh sách bệnh nhân chỉ định xét nghiệm:", error);
    return { success: false, message: "Lỗi máy chủ" };
  }
}

export async function getTestOrders() {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get("user_id")?.value;
    const doctorId = userIdStr ? parseInt(userIdStr, 10) : null;

    const [doctorUser, allLabTests] = await Promise.all([
      doctorId && Number.isSafeInteger(doctorId)
        ? prisma.user.findUnique({
            where: { id: doctorId },
            select: {
              id: true,
              fullName: true,
              doctorProfile: {
                select: {
                  specialty: { select: { name: true } },
                  department: { select: { name: true } },
                },
              },
            },
          })
        : Promise.resolve(null),
      prisma.labTest.findMany({
        orderBy: { date: "desc" },
        include: {
          patient: {
            select: {
              fullName: true,
              dob: true,
              gender: true,
              phone: true,
              avatar: true,
              patientProfile: true,
              address: true,
            },
          },
        },
      }),
    ]);

    const labTests = doctorUser
      ? allLabTests.filter((order) => doesLabTestBelongToDoctor(order, doctorUser.id, doctorUser.fullName))
      : [];

    const formattedOrders = labTests.map((order) => {
      let notesData: {
        priority?: string;
        reason?: string;
        instructions?: string;
        testsDetail?: { name: string; price?: number }[];
      } = { priority: "normal", reason: "", instructions: "" };
      try {
        if (order.notes) {
          notesData = JSON.parse(order.notes);
        }
      } catch {
        notesData.reason = order.notes || "";
      }

      const rawTestsDetail = Array.isArray(order.testsDetail)
        ? (order.testsDetail as { name?: string }[])
        : null;

      return {
        id: order.testCode || `XNCD-${order.id.toString().padStart(4, "0")}`,
        dbId: order.id,
        patientName: order.patient?.fullName || "Bệnh nhân ẩn",
        patientCode: order.patient?.patientProfile?.patientCode || "N/A",
        dob: formatDobDisplay(order.patient?.dob),
        gender: order.patient?.gender || "Khác",
        phone: order.patient?.phone || "Không có",
        avatar: order.patient?.avatar || null,
        cccd: order.patient?.patientProfile?.cccd || "Không có",
        address: order.patient?.address || "Chưa cập nhật",
        date: order.date.toLocaleString("vi-VN"),
        dateOnly: order.date.toLocaleDateString("vi-VN"),
        time: `${order.date.getHours().toString().padStart(2, "0")}:${order.date.getMinutes().toString().padStart(2, "0")}`,
        dateFilterStr: order.date.toISOString().split("T")[0],
        doctor: order.doctorName,
        tests:
          rawTestsDetail && rawTestsDetail.length > 0
            ? rawTestsDetail.map((t) => t.name || "").filter(Boolean)
            : notesData.testsDetail && Array.isArray(notesData.testsDetail) && notesData.testsDetail.length > 0
              ? notesData.testsDetail.map((t) => t.name).filter(Boolean)
              : order.testName
                ? order.testName.split(", ")
                : [],
        priority: notesData.priority || "normal",
        reason: notesData.reason || "",
        instructions: notesData.instructions || "",
        status: order.statusType || "ordered",
      };
    });

    return {
      success: true,
      data: formattedOrders,
      doctor: doctorUser
        ? {
            name: doctorUser.fullName,
            specialty:
              doctorUser.doctorProfile?.specialty?.name ||
              doctorUser.doctorProfile?.department?.name ||
              null,
          }
        : null,
    };
  } catch (error) {
    console.error("Lỗi lấy danh sách phiếu chỉ định:", error);
    return {
      success: false,
      message: error instanceof Error ? error.message : "Lỗi máy chủ",
    };
  }
}

export async function searchPatients(query: string) {
  try {
    const trimmed = query.trim();
    if (!trimmed) return { success: true, data: null };

    const patient = await prisma.user.findFirst({
      where: {
        role: "PATIENT",
        patientProfile: { patientCode: trimmed },
      },
      select: {
        id: true,
        fullName: true,
        phone: true,
        dob: true,
        patientProfile: true,
        gender: true,
        address: true,
        avatar: true,
      },
    });

    if (patient) {
      if ((patient.patientProfile?.patientCode || "").toLowerCase() !== trimmed.toLowerCase()) {
        return { success: true, data: null };
      }

      const cookieStore = await cookies();
      const userIdStr = cookieStore.get("user_id")?.value;
      const doctorId = userIdStr ? parseInt(userIdStr, 10) : null;
      const clinicalAccess =
        doctorId && Number.isSafeInteger(doctorId)
          ? await validateDoctorClinicalAccess({
              patientId: patient.id,
              doctorId,
              action: "lab_order",
            })
          : { allowed: false, message: "Chưa đăng nhập tài khoản bác sĩ.", appointment: null };

      return {
        success: true,
        data: {
          ...patient,
          dob: formatDobDisplay(patient.dob),
          gender: patient.gender || "Khác",
          patientCode: patient.patientProfile?.patientCode || "",
          cccd: patient.patientProfile?.cccd || "N/A",
          appointmentId: clinicalAccess.allowed ? clinicalAccess.appointment?.id ?? undefined : undefined,
          appointmentCode: clinicalAccess.allowed ? clinicalAccess.appointment?.appointmentCode ?? null : null,
          canOrderLab: clinicalAccess.allowed,
          blockReason: clinicalAccess.allowed ? null : (clinicalAccess.message || "Không thể chỉ định xét nghiệm."),
        },
      };
    }

    return { success: true, data: null };
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : "Lỗi máy chủ",
    };
  }
}

export async function createTestOrder(data: {
  patientId: number;
  appointmentId?: number;
  testNames: string[];
  tests: { name: string; price: number }[];
  totalPrice: number;
  doctorName: string;
  priority: string;
  reason: string;
  instructions: string;
  status: string;
}) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get("user_id")?.value;
    const doctorId = userIdStr ? parseInt(userIdStr, 10) : null;
    if (!doctorId || !Number.isSafeInteger(doctorId)) {
      return { success: false, message: "Chưa đăng nhập tài khoản bác sĩ." };
    }

    // Kiểm tra quyền khám lâm sàng của chính bác sĩ này (chặn cả nháp và phát hành nếu lịch quá hạn/chưa check-in/bác sĩ khác đang khám)
    const access = await validateDoctorClinicalAccess({
      patientId: data.patientId,
      doctorId,
      appointmentId: data.appointmentId,
      action: "lab_order",
    });
    if (!access.allowed || !access.appointment) {
      return {
        success: false,
        message:
          access.message ||
          "Bệnh nhân chưa có lượt khám hợp lệ (đã check-in / đang khám) với bạn để chỉ định xét nghiệm.",
      };
    }

    const testNamesLower = data.testNames.join(", ").toLowerCase();
    const indicesToCreate: {
      name: string;
      result: string;
      min: string;
      max: string;
      unit: string;
      status: string;
    }[] = [];

    if (testNamesLower.includes("công thức máu")) {
      indicesToCreate.push(
        { name: "WBC (Bạch cầu)", result: "6.8", min: "4.0", max: "10.0", unit: "G/L", status: "normal" },
        { name: "RBC (Hồng cầu)", result: "4.7", min: "4.2", max: "5.9", unit: "T/L", status: "normal" },
        { name: "HGB (Huyết sắc tố)", result: "14.2", min: "13.0", max: "17.5", unit: "g/dL", status: "normal" },
        { name: "PLT (Tiểu cầu)", result: "250", min: "150", max: "450", unit: "G/L", status: "normal" }
      );
    }
    if (testNamesLower.includes("đường huyết")) {
      indicesToCreate.push(
        { name: "GLU (Glucose máu)", result: "10.5", min: "4.0", max: "6.4", unit: "mmol/L", status: "abnormal" }
      );
    }
    if (testNamesLower.includes("hba1c")) {
      indicesToCreate.push(
        { name: "HbA1c", result: "7.2", min: "4.0", max: "6.0", unit: "%", status: "abnormal" }
      );
    }
    if (testNamesLower.includes("mỡ máu")) {
      indicesToCreate.push(
        { name: "CHOL (Cholesterol toàn phần)", result: "5.8", min: "0", max: "5.2", unit: "mmol/L", status: "abnormal" },
        { name: "TRIG (Triglyceride)", result: "2.1", min: "0", max: "1.7", unit: "mmol/L", status: "abnormal" },
        { name: "HDL-C", result: "1.1", min: "0.9", max: "2.0", unit: "mmol/L", status: "normal" },
        { name: "LDL-C", result: "3.5", min: "0", max: "3.4", unit: "mmol/L", status: "abnormal" }
      );
    }
    if (testNamesLower.includes("men gan")) {
      indicesToCreate.push(
        { name: "AST (SGOT)", result: "35", min: "0", max: "40", unit: "U/L", status: "normal" },
        { name: "ALT (SGPT)", result: "42", min: "0", max: "40", unit: "U/L", status: "abnormal" }
      );
    }
    if (testNamesLower.includes("ure") || testNamesLower.includes("creatinin")) {
      indicesToCreate.push(
        { name: "Ure máu", result: "5.2", min: "2.5", max: "7.5", unit: "mmol/L", status: "normal" },
        { name: "Creatinin", result: "85", min: "53", max: "106", unit: "µmol/L", status: "normal" }
      );
    }
    if (testNamesLower.includes("nước tiểu")) {
      indicesToCreate.push(
        { name: "PRO (Protein)", result: "Âm tính", min: "Âm tính", max: "", unit: "", status: "normal" },
        { name: "pH", result: "6.0", min: "4.8", max: "7.4", unit: "", status: "normal" },
        { name: "SG (Tỷ trọng)", result: "1.020", min: "1.015", max: "1.025", unit: "", status: "normal" }
      );
    }

    if (indicesToCreate.length === 0) {
      indicesToCreate.push({ name: "Chỉ số chung", result: "5.5", min: "4.0", max: "6.0", unit: "U", status: "normal" });
    }

    const notesJson = JSON.stringify({
      doctorId,
      appointmentId: access.appointment.id,
      priority: data.priority,
      reason: data.reason,
      instructions: data.instructions,
      testsDetail: data.tests,
      totalPrice: data.totalPrice,
      indices: indicesToCreate,
    });

    const [doctorUser, patientUser] = await Promise.all([
      prisma.user.findUnique({ where: { id: doctorId }, select: { id: true, fullName: true } }),
      prisma.user.findUnique({ where: { id: data.patientId }, select: { id: true, fullName: true } }),
    ]);

    const resolvedDoctorName = doctorUser?.fullName
      ? doctorUser.fullName.replace(/^BS\.?\s*/i, "").trim()
      : (data.doctorName || "Bác sĩ").replace(/^BS\.?\s*/i, "").trim();
    const patientName = patientUser?.fullName || "bệnh nhân";
    const testNamesJoined = data.testNames.join(", ");

    const now = new Date();
    const newLabTest = await withUniqueCodeRetry(
      (attempt) => generateUniqueLabTestCode(prisma, now, attempt),
      (testCode) =>
        prisma.labTest.create({
          data: {
            testCode,
            patientId: data.patientId,
            testName: testNamesJoined,
            date: now,
            doctorName: resolvedDoctorName,
            result: "Chờ cập nhật", // Default result
            statusType: data.status,
            testsDetail: data.tests,
            notes: notesJson,
          },
        }),
      "testCode"
    );

    const orderCode = newLabTest.testCode;

    if (data.status !== "draft") {
      await createNotification(
        data.patientId,
        `BS. ${resolvedDoctorName} đã chỉ định xét nghiệm`,
        `Bác sĩ đã chỉ định phiếu xét nghiệm ${orderCode} (${testNamesJoined}).${data.instructions ? ` Lưu ý: ${data.instructions}.` : ""} Nhấn để theo dõi kết quả.`,
        "LAB",
        `/patient/test-results/${newLabTest.id}`
      );

      if (doctorUser?.id) {
        await createNotification(
          doctorUser.id,
          "Chỉ định xét nghiệm mới đã có kết quả",
          `Phiếu chỉ định ${orderCode} (${testNamesJoined}) cho bệnh nhân ${patientName} đã sẵn sàng để kiểm tra và đánh giá kết quả.`,
          "LAB",
          `/doctor/test-results?id=${newLabTest.id}`
        );
      }
    }

    revalidatePath("/doctor/test-orders");
    revalidatePath("/doctor/test-results");
    revalidatePath("/patient/dashboard");
    revalidatePath("/patient/test-results");
    return { success: true, data: newLabTest };
  } catch (error) {
    console.error("Lỗi tạo phiếu chỉ định:", error);
    return {
      success: false,
      message: error instanceof Error ? error.message : "Lỗi máy chủ",
    };
  }
}
