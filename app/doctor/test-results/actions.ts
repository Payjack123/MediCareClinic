"use server";

import prisma from "@/lib/prisma";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { createNotification } from "@/app/actions/notifications";
import { syncPatientInvoices } from "@/lib/billing";
import { syncOverdueAppointmentsAndNotify } from "@/lib/appointment-overdue";
import {
  doesLabTestBelongToDoctor,
  parseLabNotesJson,
  validateDoctorClinicalAccess,
} from "@/lib/clinical-guard";

const HIDDEN_RESULT_STATUSES = new Set(["draft", "cancelled"]);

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

type RawIndexItem = {
  name?: string;
  result?: string;
  min?: string;
  max?: string;
  unit?: string;
  status?: string;
};

export async function getLabResults() {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get("user_id")?.value;
    const doctorId = userIdStr ? parseInt(userIdStr, 10) : null;
    const validDoctorId = doctorId && Number.isSafeInteger(doctorId) && doctorId > 0 ? doctorId : null;

    if (validDoctorId) {
      await syncOverdueAppointmentsAndNotify({ doctorId: validDoctorId });
    }

    const [doctorUser, allLabTests] = await Promise.all([
      validDoctorId
        ? prisma.user.findUnique({
            where: { id: validDoctorId },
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
      ? allLabTests.filter((order) => {
          const rawStatus = (order.statusType || "").trim().toLowerCase();
          if (HIDDEN_RESULT_STATUSES.has(rawStatus)) return false;
          return doesLabTestBelongToDoctor(order, doctorUser.id, doctorUser.fullName);
        })
      : [];

    // Kiểm tra trước quyền đánh giá lâm sàng cho từng cặp (patientId, appointmentId) chưa đánh giá
    const accessCheckKeys = new Map<string, { patientId: number; appointmentId: number | null }>();
    const parsedNotesById = new Map<number, Record<string, unknown> | null>();

    for (const order of labTests) {
      const parsedNotes = parseLabNotesJson(order.notes);
      parsedNotesById.set(order.id, parsedNotes);

      if (order.statusType !== "evaluated" && doctorUser) {
        const appointmentId =
          typeof parsedNotes?.appointmentId === "number" ? parsedNotes.appointmentId : null;
        const key = `${order.patientId}:${appointmentId ?? "auto"}`;
        if (!accessCheckKeys.has(key)) {
          accessCheckKeys.set(key, { patientId: order.patientId, appointmentId });
        }
      }
    }

    const accessMap = new Map<string, { allowed: boolean; message: string | null }>();
    if (doctorUser && accessCheckKeys.size > 0) {
      const entries = Array.from(accessCheckKeys.entries());
      const checked = await Promise.all(
        entries.map(async ([key, target]) => {
          const access = await validateDoctorClinicalAccess({
            patientId: target.patientId,
            doctorId: doctorUser.id,
            appointmentId: target.appointmentId,
            action: "lab_evaluate",
            syncOverdue: false,
          });
          return [
            key,
            {
              allowed: access.allowed,
              message: access.allowed
                ? null
                : access.message || "Không thể đánh giá kết quả xét nghiệm lúc này.",
            },
          ] as const;
        })
      );
      for (const [key, value] of checked) {
        accessMap.set(key, value);
      }
    }

    const results = labTests.map((order) => {
      const notesData = parsedNotesById.get(order.id) || {};

      // Map 'ordered' status from test-orders to 'waiting' in test-results
      let uiStatus = order.statusType || "waiting";
      if (uiStatus === "ordered") uiStatus = "waiting";

      // DEMO MỤC ĐÍCH: Tự động chuyển các phiếu 'waiting' đã phát hành thành 'has_result'
      // để bác sĩ có thể xem và đánh giá ngay lập tức (không cần chờ KTV nhập)
      if (uiStatus === "waiting") {
        uiStatus = "has_result";
      }

      const rawIndices = Array.isArray(notesData.indices)
        ? (notesData.indices as RawIndexItem[])
        : [];
      const formattedIndices = rawIndices.map((idx) => ({
        name: idx.name || "Chỉ số",
        result: idx.result || "--",
        min: idx.min || "",
        max: idx.max || "",
        unit: idx.unit || "",
        status: idx.status || "normal",
      }));

      const appointmentId =
        typeof notesData.appointmentId === "number" ? notesData.appointmentId : null;
      const accessKey = `${order.patientId}:${appointmentId ?? "auto"}`;
      const accessInfo =
        uiStatus === "evaluated"
          ? { allowed: false, message: null }
          : accessMap.get(accessKey) || { allowed: true, message: null };

      return {
        id: order.testCode || `XNCD-${order.id.toString().padStart(4, "0")}`,
        dbId: order.id,
        patientId: order.patientId,
        appointmentId,
        patientName: order.patient?.fullName || "Bệnh nhân ẩn",
        patientCode: order.patient?.patientProfile?.patientCode || "N/A",
        dob: formatDobDisplay(order.patient?.dob),
        gender: order.patient?.gender || "Khác",
        phone: order.patient?.phone || "Không có",
        avatar: order.patient?.avatar || null,
        cccd: order.patient?.patientProfile?.cccd || "Không có",
        address: order.patient?.address || "Chưa cập nhật",
        type: order.testName || "Xét nghiệm",
        date: order.date.toLocaleString("vi-VN"),
        dateOnly: order.date.toLocaleDateString("vi-VN"),
        time: `${order.date.getHours().toString().padStart(2, "0")}:${order.date.getMinutes().toString().padStart(2, "0")}`,
        dateFilterStr: order.date.toISOString().split("T")[0],
        technician: "KTV. Nguyễn Thị Mai",
        status: uiStatus,
        indices: formattedIndices,
        evaluation: typeof notesData.evaluation === "string" ? notesData.evaluation : null,
        doctorNote: typeof notesData.doctorNote === "string" ? notesData.doctorNote : "",
        reason: typeof notesData.reason === "string" ? notesData.reason : "",
        canEvaluate: uiStatus !== "evaluated" && accessInfo.allowed,
        evaluateBlockedReason: uiStatus === "evaluated" ? null : accessInfo.message,
      };
    });

    return {
      success: true,
      data: results,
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
    console.error("Lỗi lấy danh sách kết quả xét nghiệm:", error);
    return {
      success: false,
      message: error instanceof Error ? error.message : "Lỗi máy chủ",
    };
  }
}

export async function evaluateLabResult(dbId: number, evaluation: string, doctorNote: string) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get("user_id")?.value;
    const doctorId = userIdStr ? parseInt(userIdStr, 10) : null;
    if (!doctorId || !Number.isSafeInteger(doctorId)) {
      return { success: false, message: "Chưa đăng nhập tài khoản bác sĩ." };
    }

    const [order, doctorUser] = await Promise.all([
      prisma.labTest.findUnique({
        where: { id: dbId },
        include: { patient: { select: { fullName: true } } },
      }),
      prisma.user.findUnique({
        where: { id: doctorId },
        select: { id: true, fullName: true },
      }),
    ]);

    if (!order) return { success: false, message: "Không tìm thấy xét nghiệm" };
    if (!doctorUser) {
      return { success: false, message: "Không tìm thấy thông tin bác sĩ." };
    }

    const normalizedStatus = (order.statusType || "").trim().toLowerCase();
    if (HIDDEN_RESULT_STATUSES.has(normalizedStatus)) {
      return {
        success: false,
        message: "Phiếu xét nghiệm đang ở trạng thái nháp hoặc đã hủy, không thể đánh giá kết quả.",
      };
    }
    if (normalizedStatus === "evaluated") {
      return {
        success: false,
        message: "Phiếu xét nghiệm này đã được đánh giá trước đó.",
      };
    }

    if (!doesLabTestBelongToDoctor(order, doctorUser.id, doctorUser.fullName)) {
      return {
        success: false,
        message: "Chỉ bác sĩ trực tiếp chỉ định phiếu xét nghiệm này mới được đánh giá kết quả.",
      };
    }

    const parsedOrderNotes = parseLabNotesJson(order.notes);
    const access = await validateDoctorClinicalAccess({
      patientId: order.patientId,
      doctorId: doctorUser.id,
      appointmentId:
        typeof parsedOrderNotes?.appointmentId === "number" ? parsedOrderNotes.appointmentId : null,
      action: "lab_evaluate",
    });
    if (!access.allowed) {
      return {
        success: false,
        message: access.message || "Không thể đánh giá kết quả xét nghiệm khi không có lượt khám hợp lệ.",
      };
    }

    const doctorDisplayName = (doctorUser.fullName || order.doctorName || "Bác sĩ")
      .replace(/^BS\.?\s*/i, "")
      .trim();
    const patientName = order.patient?.fullName || "bệnh nhân";

    const evaluationLabel =
      evaluation === "normal"
        ? "Bình thường"
        : evaluation === "monitor"
          ? "Cần theo dõi"
          : evaluation === "abnormal"
            ? "Bất thường"
            : evaluation;

    const notesData: Record<string, unknown> = { ...(parsedOrderNotes || {}) };
    notesData.evaluation = evaluation;
    notesData.doctorNote = doctorNote;

    await prisma.labTest.update({
      where: { id: dbId },
      data: {
        statusType: "evaluated",
        result: evaluationLabel,
        notes: JSON.stringify(notesData),
      },
    });

    // Cộng chi phí xét nghiệm đã đánh giá vào hóa đơn và tính lại BHYT
    await syncPatientInvoices(order.patientId);

    // Gửi thông báo đến bệnh nhân khi bác sĩ đã đánh giá xong kết quả xét nghiệm
    await createNotification(
      order.patientId,
      `BS. ${doctorDisplayName} đã đánh giá kết quả xét nghiệm`,
      `Kết quả xét nghiệm "${order.testName}" đã được bác sĩ xác nhận (${evaluationLabel}).${doctorNote ? ` Nhận xét: ${doctorNote}` : ""} Nhấn để xem chi tiết.`,
      "LAB",
      `/patient/test-results/${dbId}`
    );

    // Gửi thông báo xác nhận cho bác sĩ (trỏ thẳng vào bệnh nhân để kê đơn)
    await createNotification(
      doctorUser.id,
      "Đã hoàn tất đánh giá kết quả xét nghiệm",
      `Đã đánh giá kết quả xét nghiệm "${order.testName}" cho bệnh nhân ${patientName} (${evaluationLabel}). Bạn có thể tiến hành kê đơn thuốc.`,
      "LAB",
      `/doctor/prescriptions/create?patientId=${order.patientId}`
    );

    revalidatePath("/doctor/test-results");
    revalidatePath("/doctor/test-orders");
    revalidatePath("/patient/dashboard");
    revalidatePath("/patient/test-results");
    revalidatePath("/patient/payments/history");
    revalidatePath("/patient/payments/invoices/pending");
    return { success: true };
  } catch (error) {
    console.error("Lỗi đánh giá xét nghiệm:", error);
    return {
      success: false,
      message: error instanceof Error ? error.message : "Lỗi máy chủ",
    };
  }
}
