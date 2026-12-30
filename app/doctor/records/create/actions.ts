'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { createNotification } from '@/app/actions/notifications';
import { notifyFollowUpScheduled } from '@/lib/follow-up-notifications';
import { completeExaminationByAppointmentOrPatient } from '@/lib/examination-completion';
import {
  ACTIVE_CLINICAL_APPOINTMENT_STATUSES,
  validateDoctorClinicalAccess,
} from '@/lib/clinical-guard';
import { normalizeBookingDate, vietnamDateTime } from '@/lib/booking-utils';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';
import { isExaminingStatus } from '@/lib/queue-rules';
import {
  DEFAULT_UNKNOWN_BLOOD_TYPE,
  normalizeBloodTypeInput,
  resolveBloodTypeForStorage,
} from '@/lib/blood-type';
import {
  generateUniqueRecordCode,
  withUniqueCodeRetry,
} from '@/lib/code-generator';

export async function getEligiblePatientsForMedicalRecord() {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false, message: 'Chưa đăng nhập' };
    const doctorId = parseInt(userIdStr, 10);
    if (!Number.isSafeInteger(doctorId) || doctorId <= 0) {
      return { success: false, message: 'Phiên đăng nhập không hợp lệ' };
    }

    await syncOverdueAppointmentsAndNotify({ doctorId });

    const todayIso = vietnamDateTime().date;

    const [doctor, activeAppointments] = await Promise.all([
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
          status: { in: [...ACTIVE_CLINICAL_APPOINTMENT_STATUSES] },
        },
        include: {
          patient: {
            include: { patientProfile: true },
          },
          examination: { select: { id: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    if (!doctor) return { success: false, message: 'Không tìm thấy bác sĩ' };

    const eligibleAppointments = activeAppointments.filter((apt) => {
      if (apt.examination) return false;
      if (isExaminingStatus(apt.status)) return true;
      const normalizedDate = normalizeBookingDate(apt.bookingDate);
      return !normalizedDate || normalizedDate === todayIso;
    });

    const patientIds = [...new Set(eligibleAppointments.map((a) => a.patientId))];
    const otherActiveExams =
      patientIds.length > 0
        ? await prisma.appointment.findMany({
            where: {
              patientId: { in: patientIds },
              doctorId: { not: doctorId },
              status: { in: ['ĐANG KHÁM', 'Đang khám'] },
            },
            include: {
              doctor: { select: { fullName: true } },
            },
          })
        : [];

    const blockedByOtherDoctorMap = new Map<number, string>();
    for (const other of otherActiveExams) {
      const otherName = (other.doctor?.fullName || 'bác sĩ khác').replace(/^BS\.?\s*/i, '').trim();
      blockedByOtherDoctorMap.set(
        other.patientId,
        `Bệnh nhân hiện đang được BS. ${otherName} khám${other.appointmentCode ? ` (${other.appointmentCode})` : ''}.`
      );
    }

    const candidates = eligibleAppointments
      .sort((a, b) => {
        const rank = (s: string) => (isExaminingStatus(s) ? 0 : s === 'ĐÃ CẤP SỐ' ? 1 : 2);
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        return a.bookingTime.localeCompare(b.bookingTime);
      })
      .map((apt) => {
        let extractedReason = apt.reason || 'Khám bệnh';
        if (extractedReason.includes('Lý do: ')) {
          extractedReason = extractedReason.split('Lý do: ')[1].trim();
        } else if (extractedReason.includes('Lý do khám: ')) {
          extractedReason = extractedReason.split('Lý do khám: ')[1].trim();
        }

        const otherBlockedReason = blockedByOtherDoctorMap.get(apt.patientId) || null;
        return {
          appointmentId: apt.id,
          appointmentCode: apt.appointmentCode || `LH-${apt.id}`,
          bookingDate: apt.bookingDate,
          bookingTime: apt.bookingTime,
          status: isExaminingStatus(apt.status) ? 'Đang khám' : 'Đã check-in',
          rawStatus: apt.status,
          reason: extractedReason,
          patientId: apt.patientId,
          patientCode: apt.patient.patientProfile?.patientCode || `BN${apt.patientId.toString().padStart(4, '0')}`,
          patientName: apt.patient.fullName,
          gender: apt.patient.gender || 'Nam',
          dob: apt.patient.dob || 'Chưa cập nhật',
          phone: apt.patient.phone || 'Chưa cập nhật',
          canSelect: !otherBlockedReason,
          blockReason: otherBlockedReason,
        };
      });

    return {
      success: true,
      data: {
        doctor: {
          name: doctor.fullName,
          specialty: doctor.doctorProfile?.specialty?.name || doctor.doctorProfile?.department?.name || null,
        },
        candidates,
      },
    };
  } catch (error) {
    console.error('Lỗi lấy danh sách bệnh nhân tạo bệnh án:', error);
    return { success: false, message: 'Lỗi server' };
  }
}

export async function getInitialCreateData(patientId: number, appointmentId?: number) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false, message: 'Chưa đăng nhập' };
    const doctorId = parseInt(userIdStr);

    const [doctor, patient, access, latestExamination] = await Promise.all([
      prisma.user.findUnique({
        where: { id: doctorId },
        include: {
          doctorProfile: {
            include: { specialty: true, department: true }
          }
        }
      }),
      prisma.user.findUnique({
        where: { id: patientId },
        include: { healthMetric: true, patientProfile: true }
      }),
      validateDoctorClinicalAccess({
        patientId,
        doctorId,
        appointmentId,
        action: 'medical_record',
        allowTodayUnpaidCompleted: false,
      }),
      prisma.examination.findFirst({
        where: { patientId },
        orderBy: { createdAt: 'desc' }
      }),
    ]);

    if (!doctor || !patient) return { success: false, message: 'Không tìm thấy dữ liệu' };

    const appointment = access.allowed ? access.appointment : null;

    let age = 'N/A';
    let dobStr = 'Chưa cập nhật';
    if (patient.dob) {
      dobStr = patient.dob;
      let year;
      if (dobStr.includes('/')) year = dobStr.split('/')[2];
      else if (dobStr.includes('-')) year = dobStr.split('-')[0];
      else year = dobStr.substr(-4);

      if (year && !isNaN(parseInt(year))) {
        age = (new Date().getFullYear() - parseInt(year)).toString();
      }
    }

    let extractedReason = appointment?.reason || '';
    if (extractedReason.includes('Lý do: ')) {
      extractedReason = extractedReason.split('Lý do: ')[1].trim();
    } else if (extractedReason.includes('Lý do khám: ')) {
      extractedReason = extractedReason.split('Lý do khám: ')[1].trim();
    }

    return {
      success: true,
      data: {
        doctor: {
          name: doctor.fullName,
          specialty: doctor.doctorProfile?.specialty?.name || doctor.doctorProfile?.department?.name || null
        },
        patient: {
          id: patient.id,
          code: patient.patientProfile?.patientCode || `BN${patient.id.toString().padStart(4, '0')}`,
          name: patient.fullName,
          dob: dobStr,
          age,
          gender: patient.gender || 'Nam',
          phone: patient.phone || 'Chưa cập nhật',
          address: patient.address || 'Chưa cập nhật',
          bloodType: resolveBloodTypeForStorage(patient.healthMetric?.bloodType),
          allergies: patient.healthMetric?.allergies || 'Không',
          insurance: patient.patientProfile?.insurance || 'Không',
          medicalHistory: patient.healthMetric?.medicalHistory || ''
        },
        canCreateRecord: access.allowed,
        blockReason: access.allowed ? null : (access.message || 'Không có lượt khám hợp lệ để tạo bệnh án.'),
        appointment: appointment ? {
          id: appointment.id,
          appointmentCode: appointment.appointmentCode || null,
          bookingDate: appointment.bookingDate,
          bookingTime: appointment.bookingTime,
          status: appointment.status,
          reason: extractedReason
        } : null,
        latestExamination: latestExamination ? {
          symptoms: latestExamination.symptoms || '',
          medicalHistory: latestExamination.medicalHistory || '',
          clinicalExam: latestExamination.clinicalExam || '',
          diagnosis: latestExamination.diagnosis || '',
          secondaryDiagnosis: latestExamination.secondaryDiagnosis || '',
          treatment: latestExamination.treatment || '',
          notes: latestExamination.notes || ''
        } : null
      }
    };
  } catch (error) {
    console.error('Lỗi lấy dữ liệu tạo bệnh án:', error);
    return { success: false, message: 'Lỗi server' };
  }
}

export async function createDoctorMedicalRecord(data: any) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false, message: 'Chưa đăng nhập' };
    const doctorId = parseInt(userIdStr);

    const { patientId, appointmentId, reason, symptoms, medicalHistory, clinicalExam, diagnosis, secondaryDiagnosis, treatment, notes, vitals, followUpDate, followUpTime, followUpReason, completeExam } = data;

    if (!patientId || !diagnosis || !symptoms) {
      return { success: false, message: 'Vui lòng điền đầy đủ thông tin bắt buộc' };
    }

    // Bắt buộc có lượt khám hợp lệ của chính bác sĩ hiện tại và bệnh nhân không đang khám với bác sĩ khác
    const access = await validateDoctorClinicalAccess({
      patientId,
      doctorId,
      appointmentId,
      action: 'medical_record',
      allowTodayUnpaidCompleted: false,
    });

    if (!access.allowed || !access.appointment) {
      return {
        success: false,
        message: access.message || 'Bệnh nhân không có lượt khám hợp lệ với bạn để tạo hồ sơ bệnh án.',
      };
    }

    const finalAppointmentId = access.appointment.id;

    // 1. Tạo Examination (Bệnh án) với mã bệnh án duy nhất @unique
    const examination = await withUniqueCodeRetry(
      (attempt) => generateUniqueRecordCode(prisma, new Date(), attempt),
      (recordCode) =>
        prisma.examination.create({
          data: {
            recordCode,
            patientId: patientId,
            doctorId: doctorId,
            appointmentId: finalAppointmentId,
            symptoms: symptoms,
            medicalHistory: medicalHistory,
            clinicalExam: clinicalExam,
            diagnosis: diagnosis,
            secondaryDiagnosis: secondaryDiagnosis,
            treatment: treatment,
            notes: notes,
            followUpDate: followUpDate || null,
            followUpTime: followUpTime || null,
            followUpReason: followUpReason || null
          }
        }),
      'recordCode'
    );

    // 2. Cập nhật HealthMetric (bao gồm nhóm máu kết nối trực tiếp với hồ sơ bệnh nhân)
    const parseOptionalInt = (val: unknown): number | null => {
      if (val === null || val === undefined || String(val).trim() === '') return null;
      const parsed = parseInt(String(val), 10);
      return Number.isFinite(parsed) ? parsed : null;
    };

    const parseOptionalFloat = (val: unknown): number | null => {
      if (val === null || val === undefined || String(val).trim() === '') return null;
      const parsed = parseFloat(String(val));
      return Number.isFinite(parsed) ? parsed : null;
    };

    const parsedWeight = parseOptionalFloat(vitals?.weight);
    const parsedHeight = parseOptionalFloat(vitals?.height);
    const calculatedBmi =
      parsedWeight !== null && parsedHeight !== null && parsedWeight > 0 && parsedHeight > 0
        ? Number((parsedWeight / ((parsedHeight / 100) ** 2)).toFixed(1))
        : undefined;

    const hasBloodTypeField =
      vitals !== null &&
      typeof vitals === 'object' &&
      Object.prototype.hasOwnProperty.call(vitals, 'bloodType');
    const normalizedBloodType = hasBloodTypeField
      ? normalizeBloodTypeInput(vitals.bloodType)
      : undefined;
    const bloodTypeForUpdate = hasBloodTypeField
      ? (normalizedBloodType || DEFAULT_UNKNOWN_BLOOD_TYPE)
      : undefined;
    const bloodTypeForCreate = normalizedBloodType || DEFAULT_UNKNOWN_BLOOD_TYPE;

    await prisma.healthMetric.upsert({
      where: { patientId: patientId },
      update: {
        bloodPressure: vitals?.bloodPressure || null,
        heartRate: parseOptionalInt(vitals?.heartRate),
        temperature: parseOptionalFloat(vitals?.temperature),
        respiratoryRate: parseOptionalInt(vitals?.respiratoryRate),
        spO2: parseOptionalInt(vitals?.spO2),
        weight: parsedWeight,
        height: parsedHeight,
        ...(calculatedBmi !== undefined ? { bmi: calculatedBmi } : {}),
        ...(bloodTypeForUpdate !== undefined ? { bloodType: bloodTypeForUpdate } : {}),
        medicalHistory: medicalHistory || undefined
      },
      create: {
        patientId: patientId,
        bloodPressure: vitals?.bloodPressure || null,
        heartRate: parseOptionalInt(vitals?.heartRate),
        temperature: parseOptionalFloat(vitals?.temperature),
        respiratoryRate: parseOptionalInt(vitals?.respiratoryRate),
        spO2: parseOptionalInt(vitals?.spO2),
        weight: parsedWeight,
        height: parsedHeight,
        ...(calculatedBmi !== undefined ? { bmi: calculatedBmi } : {}),
        bloodType: bloodTypeForCreate,
        medicalHistory: medicalHistory
      }
    });

    // 3. Cập nhật trạng thái Appointment sang HOÀN THÀNH, chốt hóa đơn & báo Lễ tân (khi chọn hoàn tất)
    if (completeExam !== false) {
      await completeExaminationByAppointmentOrPatient({
        appointmentId: finalAppointmentId,
        patientId,
        doctorId,
        reason,
      });
    }

    // 4. Tạo thông báo có hồ sơ bệnh án mới gửi đến bệnh nhân
    await createNotification(
      patientId,
      'Hồ sơ bệnh án mới đã được cập nhật',
      `Bác sĩ vừa cập nhật kết quả khám với chẩn đoán: ${diagnosis}. Nhấn để xem chi tiết hồ sơ bệnh án.`,
      'SUCCESS',
      `/patient/medical-record/${examination.id}`
    );

    // 5. Nếu bác sĩ có đặt lịch tái khám -> gửi thông báo lịch tái khám cho bệnh nhân & bác sĩ
    if (typeof followUpDate === 'string' && followUpDate.trim()) {
      const [doctorUser, patientUser] = await Promise.all([
        prisma.user.findUnique({ where: { id: doctorId }, select: { fullName: true } }),
        prisma.user.findUnique({ where: { id: patientId }, select: { fullName: true } }),
      ]);
      await notifyFollowUpScheduled({
        patientId,
        doctorId,
        doctorName: doctorUser?.fullName,
        patientName: patientUser?.fullName,
        followUpDate,
        followUpTime,
        followUpReason,
        patientLink: `/patient/medical-record/${examination.id}`,
        doctorLink: `/doctor/records/detail?id=${examination.id}`,
      });
    }

    revalidatePath('/patient/records');
    revalidatePath('/patient/dashboard');
    revalidatePath('/patient/medical-record');
    revalidatePath('/doctor/records');
    revalidatePath('/doctor/records/detail');
    revalidatePath('/doctor/patients');
    revalidatePath(`/doctor/patients/${patientId}`);

    return { success: true, message: 'Tạo bệnh án thành công', data: { examinationId: examination.id } };
  } catch (error) {
    console.error('Lỗi tạo bệnh án:', error);
    return { success: false, message: 'Lỗi khi lưu bệnh án' };
  }
}
