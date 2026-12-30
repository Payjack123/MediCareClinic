'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { createNotification } from '@/app/actions/notifications';
import { notifyFollowUpScheduled } from '@/lib/follow-up-notifications';
import { getPatientClinicalWorkflowStatus, syncPatientInvoices } from '@/lib/billing';
import { completeExaminationByAppointmentOrPatient } from '@/lib/examination-completion';
import { validateDoctorClinicalAccess } from '@/lib/clinical-guard';
import { generateUniquePrescriptionCode, withUniqueCodeRetry } from '@/lib/code-generator';

// 1. LẤY DANH SÁCH BỆNH NHÂN VÀ ĐƠN THUỐC CỦA BÁC SĨ (Dành cho trang Danh sách và form Chọn BN)
export async function getDoctorPrescriptionsData() {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false, message: 'Chưa đăng nhập' };
    const doctorId = parseInt(userIdStr);

    const doctor = await prisma.user.findUnique({
      where: { id: doctorId },
      include: {
        doctorProfile: {
          include: { specialty: true, department: true }
        }
      }
    });

    if (!doctor) return { success: false, message: 'Không tìm thấy bác sĩ' };

    // Lấy danh sách bệnh nhân đã khám với bác sĩ này
    const appointments = await prisma.appointment.findMany({
      where: { doctorId: doctorId },
      select: { patientId: true },
      distinct: ['patientId']
    });
    
    const patientIds = appointments.map(a => a.patientId);

    const patients = await prisma.user.findMany({
      where: { id: { in: patientIds } },
      select: { 
        id: true, fullName: true, patientProfile: true, dob: true, gender: true,
        phone: true, address: true,
        healthMetric: { select: { allergies: true } },
        examinationsAsPatient: {
          where: { doctorId },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            createdAt: true,
            symptoms: true,
            diagnosis: true,
            treatment: true,
            notes: true,
            followUpDate: true
          }
        }
      }
    });

    // Lấy toàn bộ đơn thuốc của các bệnh nhân đó do bác sĩ này kê
    const prescriptions = await prisma.prescription.findMany({
      where: { doctorId: doctorId },
      include: {
        patient: { include: { patientProfile: true } },
        items: true
      },
      orderBy: { createdAt: 'desc' }
    });

    let total = prescriptions.length;
    let draftCount = 0;
    let publishedCount = 0;
    let cancelledCount = 0;

    const formattedPrescriptions = prescriptions.map(p => {
      let status = p.status || 'Nháp';
      // Normalize statuses
      if (status === 'Chờ phát' || status === 'Đã phát') status = 'Đã kê';
      if (status === 'Đã hủy') cancelledCount++;
      else if (status === 'Đã kê') publishedCount++;
      else draftCount++;
      
      const createdDateStr = p.createdAt.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });

      let age = 'N/A';
      if (p.patient.dob) {
         const year = p.patient.dob.split('/')[2] || p.patient.dob.split('-')[0];
         if (year) age = (new Date().getFullYear() - parseInt(year)).toString();
      }

      return {
        id: p.id,
        code: p.code || `DT${p.id}`,
        patientId: p.patient.id,
        patientName: p.patient.fullName,
        patientCode: p.patient.patientProfile?.patientCode || `BN${p.patient.id}`,
        age: age,
        gender: p.patient.gender || 'Nam',
        date: createdDateStr,
        time: p.createdAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        drugCount: p.items.length,
        status: status,
        statusColor: status === 'Đã kê' ? 'text-green-700 bg-green-100 border-green-200' :
                     status === 'Nháp' ? 'text-gray-700 bg-gray-100 border-gray-200' :
                     'text-red-700 bg-red-100 border-red-200',
        diagnosis: p.diagnosis || 'Chưa có chẩn đoán', 
        type: p.type || 'Ngoại trú',
        notes: p.notes || '',
        followUpDate: p.followUpDate || ''
      };
    });

    // Gắn trạng thái quy trình (Check-in → Chỉ định XN → Kết quả XN) theo ĐÚNG BÁC SĨ hiện tại
    const patientsWithWorkflow = await Promise.all(
      patients.map(async (p) => ({
        ...p,
        workflowStatus: await getPatientClinicalWorkflowStatus(p.id, { doctorId }),
      }))
    );

    return {
      success: true,
      data: {
        doctorInfo: {
          name: doctor.fullName,
          avatar: doctor.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(doctor.fullName)}&background=172554&color=fff`,
          rating: doctor.doctorProfile?.rating || 5.0,
          specialty: doctor.doctorProfile?.specialty?.name || doctor.doctorProfile?.department?.name || null
        },
        patients: patientsWithWorkflow,
        prescriptions: formattedPrescriptions,
        kpis: { total, draft: draftCount, published: publishedCount, cancelled: cancelledCount }
      }
    };
  } catch (error) {
    return { success: false, message: 'Lỗi server' };
  }
}

// 2. TẠO ĐƠN THUỐC MỚI
export async function createFullPrescription(data: { patientId: number, diagnosis?: string, notes?: string, status?: string, followUpDate?: string, items: any[], completeExam?: boolean }) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    const doctorId = userIdStr ? parseInt(userIdStr, 10) : null;
    if (!doctorId || !Number.isSafeInteger(doctorId)) {
      return { success: false, message: 'Chưa đăng nhập tài khoản bác sĩ.' };
    }
    const isPublishing = (data.status || 'Nháp') !== 'Nháp';

    // Luôn kiểm tra quyền khám lâm sàng của chính bác sĩ này (chặn cả lưu nháp lẫn phát hành nếu lịch quá hạn/chưa check-in/bác sĩ khác đang khám)
    const access = await validateDoctorClinicalAccess({
      patientId: data.patientId,
      doctorId,
      action: 'prescription',
    });
    if (!access.allowed || !access.appointment) {
      return {
        success: false,
        message: access.message || 'Bệnh nhân không có lượt khám hợp lệ với bạn để kê đơn thuốc.',
      };
    }

    // Kiểm tra đủ quy trình trước khi phát hành đơn thuốc (Check-in → Chỉ định XN → Kết quả XN của chính bác sĩ)
    if (isPublishing) {
      const workflow = await getPatientClinicalWorkflowStatus(data.patientId, {
        doctorId,
        appointmentId: access.appointment.id,
      });
      if (!workflow.hasCheckedIn) {
        return {
          success: false,
          message: workflow.blockedReason || 'Bệnh nhân chưa được lễ tân xác nhận đến (Check-in). Không thể phát hành đơn thuốc.',
        };
      }
      if (!workflow.hasLabOrder) {
        return { success: false, message: 'Bệnh nhân chưa có phiếu chỉ định xét nghiệm thuộc lượt khám này của bạn. Vui lòng chỉ định xét nghiệm trước khi kê đơn thuốc.' };
      }
      if (!workflow.hasEvaluatedLabResult) {
        return { success: false, message: 'Bệnh nhân còn xét nghiệm chưa có kết quả hoặc chưa được bác sĩ đánh giá. Vui lòng hoàn tất đánh giá kết quả xét nghiệm trước khi kê đơn thuốc.' };
      }
    }

    const newPre = await withUniqueCodeRetry(
      (attempt) => generateUniquePrescriptionCode(prisma, new Date(), attempt),
      (code) =>
        prisma.prescription.create({
          data: {
            patientId: data.patientId,
            code,
            doctorId: doctorId,
            diagnosis: data.diagnosis,
            notes: data.notes,
            followUpDate: data.followUpDate,
            status: data.status || 'Nháp'
          }
        }),
      'code'
    );
    const code = newPre.code;

    if (data.items && data.items.length > 0) {
      await prisma.prescriptionItem.createMany({
        data: data.items.map((item: any) => ({
          prescriptionId: newPre.id,
          medicationName: item.name,
          dosage: item.dosage,
          instructions: item.instructions || item.usage || item.dosage,
          remaining: item.quantity.toString(),
          statusText: data.status || 'Nháp',
          iconType: item.form === 'Dung dịch' ? 'liquid' : 'pill',
          price: parseInt(item.price?.toString().replace(/\D/g, '')) || 0
        }))
      });
    }

    // Khi phát hành đơn thuốc: nếu hoàn tất khám thì chốt HOÀN THÀNH trước để tổng hợp đầy đủ hóa đơn (phí khám + XN + thuốc + BHYT đã xác minh)
    if (isPublishing) {
      const completionResult =
        data.completeExam !== false
          ? await completeExaminationByAppointmentOrPatient({
              appointmentId: access.appointment.id,
              patientId: data.patientId,
              doctorId,
            })
          : null;

      const [syncedInvoice, doctorUser, patientUser] = await Promise.all([
        completionResult?.syncedInvoice
          ? Promise.resolve(completionResult.syncedInvoice)
          : syncPatientInvoices(data.patientId),
        doctorId ? prisma.user.findUnique({ where: { id: doctorId }, select: { fullName: true } }) : Promise.resolve(null),
        prisma.user.findUnique({ where: { id: data.patientId }, select: { fullName: true } }),
      ]);

      const doctorName = (doctorUser?.fullName || 'Bác sĩ').replace(/^BS\.?\s*/i, '').trim();
      const patientName = patientUser?.fullName || 'bệnh nhân';
      const itemCount = data.items?.length || 0;

      await createNotification(
        data.patientId,
        `BS. ${doctorName} đã kê đơn thuốc mới`,
        `BS. ${doctorName} đã hoàn tất kết quả xét nghiệm và kê đơn thuốc mã ${code} (${itemCount} loại thuốc)${data.diagnosis ? ` - Chẩn đoán: ${data.diagnosis}` : ''}. Nhấn để xem hướng dẫn sử dụng thuốc.`,
        'PRESCRIPTION',
        `/patient/prescriptions/${newPre.id}`
      );

      if (doctorId) {
        await createNotification(
          doctorId,
          'Đã phát hành đơn thuốc',
          `Đã kê và phát hành đơn thuốc mã ${code} (${itemCount} loại thuốc) cho bệnh nhân ${patientName}${data.diagnosis ? ` (Chẩn đoán: ${data.diagnosis})` : ''}.`,
          'PRESCRIPTION',
          `/doctor/prescriptions/${newPre.id}`
        );
      }

      if (typeof data.followUpDate === 'string' && data.followUpDate.trim()) {
        await notifyFollowUpScheduled({
          patientId: data.patientId,
          doctorId,
          doctorName,
          patientName,
          followUpDate: data.followUpDate,
          patientLink: `/patient/prescriptions/${newPre.id}`,
          doctorLink: `/doctor/prescriptions/${newPre.id}`,
        });
      }

      if (syncedInvoice) {
        const bhytText = syncedInvoice.insuranceAmount > 0
          ? ` BHYT chi trả (${syncedInvoice.coveragePercent}%): -${syncedInvoice.insuranceAmount.toLocaleString('vi-VN')} ₫.`
          : '';
        await createNotification(
          data.patientId,
          'Hóa đơn viện phí đã được tổng hợp',
          `Hóa đơn ${syncedInvoice.invoiceCode}: Tổng chi phí ${syncedInvoice.totalAmount.toLocaleString('vi-VN')} ₫.${bhytText} Số tiền cần thanh toán: ${syncedInvoice.finalAmount.toLocaleString('vi-VN')} ₫.`,
          'PAYMENT',
          `/patient/payments/invoices/details?id=${syncedInvoice.invoiceCode}`
        );
      }

      revalidatePath('/patient/dashboard');
      revalidatePath('/patient/prescriptions');
      revalidatePath('/patient/payments/history');
      revalidatePath('/patient/payments/invoices/pending');
      revalidatePath('/doctor/prescriptions');
    }

    return { success: true, message: 'Lưu đơn thuốc thành công!', id: newPre.id };
  } catch (error) {
    console.error(error);
    return { success: false, message: 'Lỗi khi lưu đơn thuốc' };
  }
}

// 3. CHI TIẾT ĐƠN THUỐC
export async function getPrescriptionById(id: number) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false, message: 'Chưa đăng nhập' };
    const doctorId = parseInt(userIdStr);

    const prescription = await prisma.prescription.findUnique({
      where: { id },
      include: {
        items: true,
        patient: { include: { patientProfile: true } },
        doctor: { include: { doctorProfile: true } }
      }
    });

    if (!prescription) return { success: false, message: 'Không tìm thấy đơn thuốc' };
    if (prescription.doctorId !== doctorId) return { success: false, message: 'Không có quyền truy cập' };

    let status = prescription.status || 'Nháp';
    if (status === 'Chờ phát' || status === 'Đã phát') status = 'Đã kê';

    return { 
      success: true, 
      data: {
        ...prescription,
        status,
        code: prescription.code || `DT${prescription.id}`
      }
    };
  } catch (error: any) {
    console.error("Lỗi getPrescriptionById:", error);
    return { success: false, message: 'Lỗi server' };
  }
}

// 4. SỬA ĐƠN THUỐC (Chỉ áp dụng khi Nháp)
export async function updatePrescription(id: number, data: { diagnosis?: string, notes?: string, status?: string, items: any[] }) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    const doctorId = userIdStr ? parseInt(userIdStr, 10) : null;
    if (!doctorId || !Number.isSafeInteger(doctorId)) {
      return { success: false, message: 'Chưa đăng nhập' };
    }

    const existing = await prisma.prescription.findUnique({ where: { id } });
    if (!existing) return { success: false, message: 'Không tìm thấy đơn thuốc' };
    if (existing.doctorId !== doctorId) return { success: false, message: 'Không có quyền chỉnh sửa đơn thuốc này' };

    const access = await validateDoctorClinicalAccess({
      patientId: existing.patientId,
      doctorId,
      action: 'prescription',
    });
    if (!access.allowed) {
      return {
        success: false,
        message: access.message || 'Không thể chỉnh sửa đơn thuốc khi không có lượt khám hợp lệ.',
      };
    }

    await prisma.prescription.update({
      where: { id },
      data: {
        diagnosis: data.diagnosis,
        notes: data.notes,
        status: data.status || 'Nháp'
      }
    });

    // Xóa item cũ và tạo item mới để dễ quản lý
    await prisma.prescriptionItem.deleteMany({ where: { prescriptionId: id } });
    
    if (data.items && data.items.length > 0) {
      await prisma.prescriptionItem.createMany({
        data: data.items.map((item: any) => ({
          prescriptionId: id,
          medicationName: item.name,
          dosage: item.dosage,
          instructions: item.instructions || item.usage || item.dosage,
          remaining: item.quantity.toString(),
          statusText: data.status || 'Nháp',
          iconType: item.form === 'Dung dịch' ? 'liquid' : 'pill',
          price: parseInt(item.price?.toString().replace(/\D/g, '')) || 0
        }))
      });
    }

    return { success: true, message: 'Cập nhật đơn thuốc thành công' };
  } catch (error) {
    console.error(error);
    return { success: false, message: 'Lỗi cập nhật đơn thuốc' };
  }
}

// 5. PHÁT HÀNH ĐƠN
export async function publishPrescription(id: number, options?: { completeExam?: boolean }) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    const doctorId = userIdStr ? parseInt(userIdStr, 10) : null;
    if (!doctorId || !Number.isSafeInteger(doctorId)) {
      return { success: false, message: 'Chưa đăng nhập' };
    }

    const existing = await prisma.prescription.findUnique({ where: { id } });
    if (!existing) return { success: false, message: 'Không tìm thấy đơn thuốc' };
    if (existing.doctorId !== doctorId) {
      return { success: false, message: 'Không có quyền phát hành đơn thuốc của bác sĩ khác.' };
    }

    // Kiểm tra quyền khám lâm sàng & đủ quy trình theo ĐÚNG bác sĩ hiện tại
    const workflow = await getPatientClinicalWorkflowStatus(existing.patientId, { doctorId });
    if (!workflow.hasCheckedIn || !workflow.activeAppointmentId) {
      return {
        success: false,
        message: workflow.blockedReason || 'Bệnh nhân chưa được lễ tân xác nhận đến (Check-in).',
      };
    }
    if (!workflow.hasLabOrder) {
      return { success: false, message: 'Bệnh nhân chưa có phiếu chỉ định xét nghiệm thuộc lượt khám này của bạn.' };
    }
    if (!workflow.hasEvaluatedLabResult) {
      return { success: false, message: 'Vui lòng hoàn tất đánh giá kết quả xét nghiệm trước khi phát hành đơn thuốc.' };
    }

    const published = await prisma.prescription.update({
      where: { id },
      data: { status: 'Đã kê' },
      include: {
        items: true,
        doctor: { select: { id: true, fullName: true } },
        patient: { select: { fullName: true } },
      },
    });

    // Nếu hoàn tất khám thì chốt HOÀN THÀNH trước để tổng hợp đầy đủ hóa đơn (phí khám + XN + thuốc + BHYT đã xác minh)
    const completionResult =
      options?.completeExam !== false
        ? await completeExaminationByAppointmentOrPatient({
            appointmentId: workflow.activeAppointmentId,
            patientId: published.patientId,
            doctorId,
          })
        : null;

    const syncedInvoice =
      completionResult?.syncedInvoice ?? (await syncPatientInvoices(published.patientId));
    const doctorName = (published.doctor?.fullName || 'Bác sĩ').replace(/^BS\.?\s*/i, '').trim();
    const patientName = published.patient?.fullName || 'bệnh nhân';
    const itemCount = published.items?.length || 0;

    await createNotification(
      published.patientId,
      `BS. ${doctorName} đã kê đơn thuốc mới`,
      `BS. ${doctorName} đã hoàn tất kết quả xét nghiệm và phát hành đơn thuốc mã ${published.code} (${itemCount} loại thuốc)${published.diagnosis ? ` - Chẩn đoán: ${published.diagnosis}` : ''}. Nhấn để xem hướng dẫn sử dụng thuốc.`,
      'PRESCRIPTION',
      `/patient/prescriptions/${published.id}`
    );

    if (published.doctorId) {
      await createNotification(
        published.doctorId,
        'Đã phát hành đơn thuốc',
        `Đã phát hành đơn thuốc mã ${published.code} (${itemCount} loại thuốc) cho bệnh nhân ${patientName}${published.diagnosis ? ` (Chẩn đoán: ${published.diagnosis})` : ''}.`,
        'PRESCRIPTION',
        `/doctor/prescriptions/${published.id}`
      );
    }

    if (typeof published.followUpDate === 'string' && published.followUpDate.trim()) {
      await notifyFollowUpScheduled({
        patientId: published.patientId,
        doctorId: published.doctorId,
        doctorName,
        patientName,
        followUpDate: published.followUpDate,
        patientLink: `/patient/prescriptions/${published.id}`,
        doctorLink: `/doctor/prescriptions/${published.id}`,
      });
    }

    if (syncedInvoice) {
      const bhytText = syncedInvoice.insuranceAmount > 0
        ? ` BHYT chi trả (${syncedInvoice.coveragePercent}%): -${syncedInvoice.insuranceAmount.toLocaleString('vi-VN')} ₫.`
        : '';
      await createNotification(
        published.patientId,
        'Hóa đơn viện phí đã được tổng hợp',
        `Hóa đơn ${syncedInvoice.invoiceCode}: Tổng chi phí ${syncedInvoice.totalAmount.toLocaleString('vi-VN')} ₫.${bhytText} Số tiền cần thanh toán: ${syncedInvoice.finalAmount.toLocaleString('vi-VN')} ₫.`,
        'PAYMENT',
        `/patient/payments/invoices/details?id=${syncedInvoice.invoiceCode}`
      );
    }

    revalidatePath('/patient/dashboard');
    revalidatePath('/patient/prescriptions');
    revalidatePath('/patient/payments/history');
    revalidatePath('/patient/payments/invoices/pending');
    revalidatePath('/doctor/prescriptions');
    return { success: true, message: 'Đã phát hành đơn thuốc và tổng hợp hóa đơn' };
  } catch (error) {
    return { success: false, message: 'Lỗi khi phát hành' };
  }
}

// 6. HỦY ĐƠN
export async function cancelPrescription(id: number) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    const doctorId = userIdStr ? parseInt(userIdStr, 10) : null;
    if (!doctorId || !Number.isSafeInteger(doctorId)) {
      return { success: false, message: 'Chưa đăng nhập' };
    }

    const existing = await prisma.prescription.findUnique({ where: { id } });
    if (!existing) return { success: false, message: 'Không tìm thấy đơn thuốc' };
    if (existing.doctorId !== doctorId) {
      return { success: false, message: 'Không có quyền hủy đơn thuốc của bác sĩ khác.' };
    }

    await prisma.prescription.update({
      where: { id },
      data: { status: 'Đã hủy' }
    });
    await syncPatientInvoices(existing.patientId);
    revalidatePath('/doctor/prescriptions');
    revalidatePath('/patient/prescriptions');
    revalidatePath('/patient/payments/invoices/pending');
    return { success: true, message: 'Đã hủy đơn thuốc' };
  } catch (error) {
    return { success: false, message: 'Lỗi khi hủy đơn' };
  }
}