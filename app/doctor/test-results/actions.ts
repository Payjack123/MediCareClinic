"use server";

import prisma from "@/lib/prisma";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { createNotification } from "@/app/actions/notifications";
import { syncPatientInvoices } from "@/lib/billing";
import {
  doesLabTestBelongToDoctor,
  parseLabNotesJson,
  validateDoctorClinicalAccess,
} from "@/lib/clinical-guard";

export async function getLabResults() {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get("user_id")?.value;
    const doctorId = userIdStr ? parseInt(userIdStr, 10) : null;
    const doctorUser =
      doctorId && Number.isSafeInteger(doctorId)
        ? await prisma.user.findUnique({ where: { id: doctorId }, select: { id: true, fullName: true } })
        : null;

    const allLabTests = await prisma.labTest.findMany({
      orderBy: { date: "desc" },
      include: {
        patient: {
          select: { fullName: true, dob: true, gender: true, phone: true, avatar: true, patientProfile: true, address: true },
        },
      },
    });

    const labTests = doctorUser
      ? allLabTests.filter((order) => doesLabTestBelongToDoctor(order, doctorUser.id, doctorUser.fullName))
      : [];

    const results = labTests.map((order) => {
      let notesData: any = {};
      try {
        if (order.notes) {
          notesData = JSON.parse(order.notes);
        }
      } catch (e) {
        // fallback
      }

      // Map 'ordered' status from test-orders to 'waiting' in test-results
      let uiStatus = order.statusType;
      if (uiStatus === "ordered") uiStatus = "waiting";

      // DEMO MỤC ĐÍCH: Tự động chuyển tất cả các phiếu 'waiting' thành 'has_result' 
      // để bác sĩ có thể xem và đánh giá ngay lập tức (không cần chờ KTV nhập)
      if (uiStatus === "waiting") {
         uiStatus = "has_result";
      }

      // Format indices for UI
      const rawIndices = Array.isArray(notesData.indices) ? notesData.indices : [];
      const formattedIndices = rawIndices.map((idx: any) => ({
        name: idx.name,
        result: idx.result,
        min: idx.min || "",
        max: idx.max || "",
        unit: idx.unit || "",
        status: idx.status,
      }));

      let formattedDob = order.patient?.dob;
      if (formattedDob && formattedDob.includes("-")) {
        const parts = formattedDob.split("-");
        if (parts.length === 3) formattedDob = `${parts[2]}/${parts[1]}/${parts[0]}`;
      }

      return {
        id: order.testCode || `XNCD-${order.id.toString().padStart(4, "0")}`,
        dbId: order.id,
        patientName: order.patient?.fullName || "Bệnh nhân ẩn",
        patientCode: order.patient?.patientProfile?.patientCode || "N/A",
        dob: formattedDob,
        gender: order.patient?.gender || "Khác",
        phone: order.patient?.phone || "Không có",
        avatar: order.patient?.avatar || null,
        cccd: order.patient?.patientProfile?.cccd || "Không có",
        address: order.patient?.address || "Chưa cập nhật",
        type: order.testName || "Xét nghiệm",
        date: order.date.toLocaleString("vi-VN"),
        dateOnly: order.date.toLocaleDateString("vi-VN"),
        time: `${order.date.getHours().toString().padStart(2, '0')}:${order.date.getMinutes().toString().padStart(2, '0')}`,
        dateFilterStr: order.date.toISOString().split('T')[0],
        technician: "KTV. Nguyễn Thị Mai",
        status: uiStatus,
        indices: formattedIndices,
        evaluation: notesData.evaluation || null,
        doctorNote: notesData.doctorNote || "",
      };
    });

    return { success: true, data: results };
  } catch (error: any) {
    console.error("Lỗi lấy danh sách kết quả xét nghiệm:", error);
    return { success: false, message: error.message || "Lỗi máy chủ" };
  }
}

export async function evaluateLabResult(dbId: number, evaluation: string, doctorNote: string) {
  try {
    const order = await prisma.labTest.findUnique({
      where: { id: dbId },
      include: { patient: { select: { fullName: true } } },
    });
    if (!order) return { success: false, message: "Không tìm thấy xét nghiệm" };

    const cookieStore = await cookies();
    const userIdStr = cookieStore.get("user_id")?.value;
    const doctorId = userIdStr ? parseInt(userIdStr, 10) : null;
    if (!doctorId || !Number.isSafeInteger(doctorId)) {
      return { success: false, message: "Chưa đăng nhập tài khoản bác sĩ." };
    }
    const doctorUser = await prisma.user.findUnique({
      where: { id: doctorId },
      select: { id: true, fullName: true },
    });
    if (!doctorUser) {
      return { success: false, message: "Không tìm thấy thông tin bác sĩ." };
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

    const doctorDisplayName = (doctorUser?.fullName || order.doctorName || "Bác sĩ")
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

    let notesData: any = {};
    try {
      if (order.notes) notesData = JSON.parse(order.notes);
    } catch (e) {}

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

    // Gửi thông báo xác nhận cho bác sĩ
    if (doctorUser?.id) {
      await createNotification(
        doctorUser.id,
        "Đã hoàn tất đánh giá kết quả xét nghiệm",
        `Đã đánh giá kết quả xét nghiệm "${order.testName}" cho bệnh nhân ${patientName} (${evaluationLabel}). Bạn có thể tiến hành kê đơn thuốc.`,
        "LAB",
        "/doctor/prescriptions/create"
      );
    }

    revalidatePath("/doctor/test-results");
    revalidatePath("/patient/dashboard");
    revalidatePath("/patient/test-results");
    revalidatePath("/patient/payments/history");
    revalidatePath("/patient/payments/invoices/pending");
    return { success: true };
  } catch (error: any) {
    console.error("Lỗi đánh giá xét nghiệm:", error);
    return { success: false, message: error.message || "Lỗi máy chủ" };
  }
}
