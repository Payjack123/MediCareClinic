// app/actions/doctor.ts
'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import {
  generateUniqueLabTestCode,
  generateUniquePrescriptionCode,
  generateUniqueRecordCode,
  withUniqueCodeRetry,
} from '@/lib/code-generator';
import { bookingDateAliases, vietnamDateTime } from '@/lib/booking-utils';
import { buildDoctorTodayTimeline } from '@/lib/doctor-schedule-timeline';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';
import { validateDoctorClinicalAccess } from '@/lib/clinical-guard';
import { completeExaminationByAppointmentOrPatient } from '@/lib/examination-completion';

async function resolveDoctorId(): Promise<number | null> {
  const cookieStore = await cookies();
  const signedToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(signedToken);
  if (session?.uid) return session.uid;

  const userIdStr = cookieStore.get('user_id')?.value;
  if (!userIdStr) return null;
  const parsed = parseInt(userIdStr, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

// 1. LẤY DỮ LIỆU DASHBOARD
export async function getDoctorDashboardData() {
  try {
    const doctorId = await resolveDoctorId();
    if (!doctorId) return { success: false, message: 'Chưa đăng nhập' };

    // Lấy ngày & giờ hiện tại theo múi giờ Việt Nam (UTC+7), hỗ trợ cả YYYY-MM-DD và DD/MM/YYYY
    const nowVN = vietnamDateTime();
    const todayIso = nowVN.date;
    const todayAliases = bookingDateAliases(todayIso);
    const todayDisplayDate = todayAliases[1] || todayIso;

    // Lấy thông tin bác sĩ
    const doctor = await prisma.user.findUnique({
      where: { id: doctorId },
      include: { doctorProfile: { include: { specialty: true, department: true } } }
    });

    if (!doctor) return { success: false, message: 'Không tìm thấy bác sĩ' };

    await syncOverdueAppointmentsAndNotify({ doctorId });

    // Thống kê KPIs và lịch trực hôm nay song song để tối ưu tốc độ
    const [todayAppts, todaySchedules, totalPatients, prescriptions, pendingLabs] = await Promise.all([
      prisma.appointment.findMany({
        where: { doctorId, bookingDate: { in: todayAliases } },
        include: { patient: { select: { id: true, fullName: true, patientProfile: true, gender: true, dob: true } } },
        orderBy: { bookingTime: 'asc' }
      }),
      prisma.doctorSchedule.findMany({
        where: { doctorId, date: todayIso },
        include: { clinic: { include: { facility: true } } },
        orderBy: { id: 'asc' }
      }),
      prisma.appointment.groupBy({
        by: ['patientId'],
        where: { doctorId }
      }),
      prisma.prescription.count({ 
        where: { patient: { appointmentsAsPatient: { some: { doctorId } } } } 
      }),
      prisma.labTest.count({ 
        where: { doctorName: doctor.fullName, statusType: 'PENDING' } 
      })
    ]);

    const todayWorkTimeline = buildDoctorTodayTimeline(todaySchedules, todayAppts, nowVN.minutes);

    return {
      success: true,
      data: {
        doctor,
        stats: {
          todayCount: todayAppts.length,
          totalPatients: totalPatients.length,
          prescriptionsCount: prescriptions,
          pendingLabsCount: pendingLabs
        },
        appointments: todayAppts,
        todayWorkTimeline,
        todayDateLabel: todayDisplayDate,
        currentTimeMinutes: nowVN.minutes,
      }
    };
  } catch (error) {
    console.error('Lỗi lấy dữ liệu bác sĩ:', error);
    return { success: false, message: 'Lỗi server' };
  }
}

// 2. LƯU KẾT QUẢ KHÁM BỆNH
export async function saveExamination(data: { appointmentId: number, patientId: number, symptoms: string, diagnosis: string, notes: string }) {
  try {
    const doctorId = await resolveDoctorId();
    if (!doctorId) return { success: false, message: 'Chưa đăng nhập' };

    const access = await validateDoctorClinicalAccess({
      patientId: data.patientId,
      doctorId,
      appointmentId: data.appointmentId,
      action: 'medical_record',
      allowTodayUnpaidCompleted: false,
    });
    if (!access.allowed || !access.appointment) {
      return { success: false, message: access.message || 'Không có lượt khám hợp lệ để lưu bệnh án.' };
    }

    await withUniqueCodeRetry(
      (attempt) => generateUniqueRecordCode(prisma, new Date(), attempt),
      async (recordCode) => {
        await prisma.examination.create({
          data: {
            recordCode,
            appointmentId: access.appointment!.id,
            patientId: data.patientId,
            doctorId: doctorId,
            symptoms: data.symptoms,
            diagnosis: data.diagnosis,
            notes: data.notes
          }
        });
        return recordCode;
      },
      'recordCode'
    );

    await completeExaminationByAppointmentOrPatient({
      appointmentId: access.appointment.id,
      patientId: data.patientId,
      doctorId,
    });

    return { success: true, message: 'Đã lưu bệnh án thành công!' };
  } catch (error) {
    return { success: false, message: 'Lỗi khi lưu bệnh án.' };
  }
}

// 3. LƯU ĐƠN THUỐC
export async function savePrescription(patientId: number, items: any[]) {
  try {
    const doctorId = await resolveDoctorId();
    if (!doctorId) return { success: false, message: 'Chưa đăng nhập' };

    const access = await validateDoctorClinicalAccess({
      patientId,
      doctorId,
      action: 'prescription',
    });
    if (!access.allowed) {
      return { success: false, message: access.message || 'Không có lượt khám hợp lệ để lưu đơn thuốc.' };
    }

    await withUniqueCodeRetry(
      (attempt) => generateUniquePrescriptionCode(prisma, new Date(), attempt),
      async (code) => {
        await prisma.prescription.create({
          data: {
            patientId,
            doctorId,
            code,
            items: {
              create: items.map(item => ({
                medicationName: item.name,
                dosage: item.dosage,
                instructions: item.time,
                remaining: item.qty,
                statusText: 'Đang dùng',
                iconType: 'pill'
              }))
            }
          }
        });
        return code;
      },
      'code'
    );
    return { success: true, message: 'Đã lưu đơn thuốc!' };
  } catch (error) {
    return { success: false, message: 'Lỗi khi lưu đơn thuốc.' };
  }
}

// 4. GỬI YÊU CẦU XÉT NGHIỆM
export async function saveLabRequests(patientId: number, tests: string[], notes: string) {
  try {
    const doctorId = await resolveDoctorId();
    if (!doctorId) return { success: false, message: 'Chưa đăng nhập' };

    const access = await validateDoctorClinicalAccess({
      patientId,
      doctorId,
      action: 'lab_order',
    });
    if (!access.allowed || !access.appointment) {
      return { success: false, message: access.message || 'Không có lượt khám hợp lệ để chỉ định xét nghiệm.' };
    }

    const doctor = await prisma.user.findUnique({ where: { id: doctorId } });

    for (const testName of tests) {
      await withUniqueCodeRetry(
        (attempt) => generateUniqueLabTestCode(prisma, new Date(), attempt),
        async (testCode) => {
          await prisma.labTest.create({
            data: {
              testCode,
              patientId,
              testName,
              date: new Date(),
              doctorName: doctor?.fullName || 'Bác sĩ',
              result: 'Đang chờ kết quả',
              statusType: 'PENDING',
              notes: JSON.stringify({
                doctorId,
                appointmentId: access.appointment!.id,
                reason: notes,
              }),
            }
          });
          return testCode;
        },
        'testCode'
      );
    }

    return { success: true, message: 'Đã gửi yêu cầu xét nghiệm!' };
  } catch (error) {
    return { success: false, message: 'Lỗi khi gửi yêu cầu.' };
  }
}