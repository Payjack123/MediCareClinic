'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { normalizeBookingDate } from '@/lib/booking-utils';
import { syncOverdueAppointmentsAndNotify } from '@/lib/appointment-overdue';
import { validateDoctorClinicalAccess } from '@/lib/clinical-guard';

export async function getDoctorPatientsData() {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false, message: 'Chưa đăng nhập' };
    const doctorId = parseInt(userIdStr);

    const doctor = await prisma.user.findUnique({
      where: { id: doctorId },
      include: { doctorProfile: { include: { specialty: true, department: true } } }
    });

    if (!doctor) return { success: false, message: 'Không tìm thấy bác sĩ' };

    await syncOverdueAppointmentsAndNotify({ doctorId });

    // Lấy tất cả lịch khám để phân tích bệnh nhân của bác sĩ
    const appointments = await prisma.appointment.findMany({
      where: {
        doctorId: doctorId,
        patientId: { not: doctorId } 
      },
      include: {
        patient: {
          include: { 
            patientProfile: true,
            healthMetric: true,
            examinationsAsPatient: {
              orderBy: { createdAt: 'desc' },
              take: 1
            }
          }
        },
        examination: true
      },
      orderBy: { bookingDate: 'desc' }
    });

    if (appointments.length === 0) {
      return {
        success: true,
        data: {
          doctorInfo: {
            name: doctor.fullName,
            specialty: doctor.doctorProfile?.specialty?.name || doctor.doctorProfile?.department?.name || null,
            avatar: doctor.avatar || `https://ui-avatars.com/api/?name=${doctor.fullName.replace(/ /g, '+')}&background=172554&color=fff`,
            rating: doctor.doctorProfile?.rating || 5
          },
          patients: [],
          kpis: { total: 0, new: 0, inTreatment: 0, completed: 0 }
        }
      };
    }

    const uniquePatientsMap = new Map();
    const historyMap = new Map();
    const todayStr = new Date().toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
    let newPatientsTodayCount = 0;

    appointments.forEach(apt => {
      const pId = apt.patientId;

      if (!uniquePatientsMap.has(pId)) {
        let age = 'N/A';
        let dobStr = 'Chưa cập nhật';
        if (apt.patient.dob) {
          dobStr = apt.patient.dob;
          let year;
          if (dobStr.includes('/')) {
            year = dobStr.split('/')[2];
          } else if (dobStr.includes('-')) {
            year = dobStr.split('-')[0];
          } else {
            year = dobStr.substr(-4);
          }

          if (year && !isNaN(parseInt(year))) {
            age = (new Date().getFullYear() - parseInt(year)).toString();
          }
        }

        let lastRecordId = apt.patient.examinationsAsPatient?.[0]?.id || null;

        let statusText = 'Đã từng khám';
        if (apt.status === 'ĐÃ XÁC NHẬN' || apt.status === 'ĐANG KHÁM') {
           statusText = 'Đang theo dõi';
        }
        if (apt.reason?.toLowerCase().includes('tái khám')) {
           statusText = 'Tái khám';
        }

        uniquePatientsMap.set(pId, {
          id: apt.patient.id,
          code: apt.patient.patientProfile?.patientCode || `BN${apt.patient.id.toString().padStart(4, '0')}`,
          name: apt.patient.fullName,
          age: age,
          dob: dobStr,
          gender: apt.patient.gender || 'Nam',
          phone: apt.patient.phone || 'Chưa cập nhật',
          email: apt.patient.email || 'Chưa cập nhật',
          blood: apt.patient.healthMetric?.bloodPressure ? 'Có dữ liệu' : 'Chưa đo',
          address: apt.patient.address || 'Chưa cập nhật',
          spec: apt.specialty || 'Nội tổng quát',
          lastVisit: apt.bookingDate,
          status: statusText,
          statusColor: 'bg-blue-100 text-blue-700 border-blue-200',
          lastRecordId: lastRecordId,
          appointments: [] // Store for filters
        });
      }

      // Add to patient appointments for Today filter
      const pData = uniquePatientsMap.get(pId);
      pData.appointments.push(apt.bookingDate);
      
      if (apt.bookingDate === todayStr) {
         pData.hasTodayAppointment = true;
      }

      if (!historyMap.has(pId)) {
        historyMap.set(pId, []);
      }
      historyMap.get(pId).push({
        id: `LK${apt.id}`,
        date: apt.bookingDate,
        time: apt.bookingTime,
        dept: apt.specialty,
        status: apt.status,
      });
    });

    const formattedPatients = Array.from(uniquePatientsMap.values());
    await Promise.all(
      formattedPatients.map(async (p) => {
        p.history = historyMap.get(p.id);
        if (p.hasTodayAppointment && !historyMap.get(p.id).find((h: any) => h.date < todayStr)) {
          newPatientsTodayCount++;
        }
        const access = await validateDoctorClinicalAccess({
          patientId: p.id,
          doctorId,
          action: 'medical_record',
          allowTodayUnpaidCompleted: false,
          syncOverdue: false,
        });
        p.canCreateRecord = access.allowed;
        p.createRecordBlockedReason = access.allowed ? null : (access.message || null);
        p.activeAppointmentId = access.allowed ? access.appointment?.id ?? null : null;
      })
    );

    let inTreatment = 0;
    let completedCount = 0;

    formattedPatients.forEach(p => {
      if (p.status === 'Đang theo dõi' || p.status === 'Tái khám') inTreatment++;
      if (p.status === 'Đã từng khám') completedCount++;
    });

    return {
      success: true,
      data: {
        doctorInfo: {
          name: doctor.fullName,
          specialty: doctor.doctorProfile?.specialty?.name || doctor.doctorProfile?.department?.name || null,
          avatar: doctor.avatar || `https://ui-avatars.com/api/?name=${doctor.fullName.replace(/ /g, '+')}&background=172554&color=fff`,
          rating: doctor.doctorProfile?.rating || 5
        },
        patients: formattedPatients,
        kpis: {
          total: formattedPatients.length,
          new: newPatientsTodayCount,
          inTreatment: inTreatment,
          completed: completedCount
        }
      }
    };
  } catch (error) {
    console.error('Lỗi Backend:', error);
    return { success: false, message: 'Lỗi khi lấy dữ liệu bệnh nhân' };
  }
}

export async function getPatientDetailForDoctor(patientId: number) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;
    if (!userIdStr) return { success: false, message: 'Chưa đăng nhập' };
    const doctorId = parseInt(userIdStr);

    const doctor = await prisma.user.findUnique({
      where: { id: doctorId },
      include: { doctorProfile: { include: { specialty: true, department: true } } }
    });

    if (!doctor) return { success: false, message: 'Không tìm thấy bác sĩ' };

    const patient = await prisma.user.findUnique({
      where: { id: patientId, role: 'PATIENT' },
      include: {
        patientProfile: true,
        healthMetric: true,
        appointmentsAsPatient: {
          orderBy: { bookingDate: 'desc' },
          include: {
            doctor: true
          }
        },
        examinationsAsPatient: {
          orderBy: { createdAt: 'desc' },
          include: {
            doctor: true
          }
        },
        prescriptions: {
          orderBy: { createdAt: 'desc' },
          include: {
            doctor: true,
            items: true
          }
        },
        labTests: {
          orderBy: { date: 'desc' }
        }
      }
    });

    if (!patient) return { success: false, message: 'Không tìm thấy bệnh nhân' };

    const clinicalAccess = await validateDoctorClinicalAccess({
      patientId,
      doctorId,
      action: 'medical_record',
      allowTodayUnpaidCompleted: false,
    });

    let age = 'N/A';
    if (patient.dob) {
      const dobStr = patient.dob;
      let year;
      if (dobStr.includes('/')) year = dobStr.split('/')[2];
      else if (dobStr.includes('-')) year = dobStr.split('-')[0];
      else year = dobStr.substr(-4);
      
      if (year && !isNaN(parseInt(year))) {
        age = (new Date().getFullYear() - parseInt(year)).toString();
      }
    }

    const patientData = {
      id: patient.id,
      code: patient.patientProfile?.patientCode || `BN${patient.id.toString().padStart(4, '0')}`,
      name: patient.fullName,
      dob: patient.dob || 'Chưa cập nhật',
      age: age,
      gender: patient.gender || 'Nam',
      phone: patient.phone || 'Chưa cập nhật',
      email: patient.email || 'Chưa cập nhật',
      address: patient.address || 'Chưa cập nhật',
      cccd: patient.patientProfile?.cccd || 'Chưa cập nhật',
      bhyt: patient.patientProfile?.bhyt || 'Chưa cập nhật',
      healthMetric: patient.healthMetric,
      canCreateRecord: clinicalAccess.allowed,
      createRecordBlockedReason: clinicalAccess.allowed ? null : (clinicalAccess.message || null),
      activeAppointmentId: clinicalAccess.allowed ? clinicalAccess.appointment?.id ?? null : null,
      
      // Mảng Lịch hẹn (chuẩn hóa ngày DD/MM/YYYY và sắp xếp giảm dần theo đúng ngày/giờ thực tế)
      appointments: patient.appointmentsAsPatient
        .map(a => {
          let extractedReason = a.reason || 'Không rõ';
          if (extractedReason.includes('Triệu chứng/Lý do khám: ')) {
            extractedReason = extractedReason.split('Triệu chứng/Lý do khám: ')[1].split('-')[0].trim();
          } else if (extractedReason.includes('Lý do khám: ')) {
            extractedReason = extractedReason.split('Lý do khám: ')[1].split('-')[0].trim();
          } else if (extractedReason.includes('. Lý do: ')) {
            extractedReason = extractedReason.split('. Lý do: ')[1].split('-')[0].trim();
          } else if (extractedReason.includes('Người khám:') || extractedReason.includes('Mã thanh toán:')) {
            extractedReason = 'Khám bệnh';
          }

          const isoDate = normalizeBookingDate(a.bookingDate) || '';
          const displayDate = isoDate ? isoDate.split('-').reverse().join('/') : a.bookingDate;

          return {
            id: a.id,
            date: displayDate,
            isoDate,
            time: a.bookingTime,
            doctor: a.doctor?.fullName || 'Không rõ',
            department: a.specialty || 'Đa khoa',
            room: a.room || 'Chưa sắp phòng',
            reason: extractedReason,
            status: a.status,
            createdAtTs: a.createdAt.getTime(),
          };
        })
        .sort((a, b) => {
          if (a.isoDate !== b.isoDate) return b.isoDate.localeCompare(a.isoDate);
          if (a.time !== b.time) return b.time.localeCompare(a.time);
          return b.createdAtTs - a.createdAtTs;
        }),

      // Mảng Bệnh án
      records: patient.examinationsAsPatient.map(e => ({
        id: e.id,
        date: e.createdAt,
        doctor: e.doctor?.fullName || 'Không rõ',
        diagnosis: e.diagnosis,
        symptoms: e.symptoms
      })),

      // Đơn thuốc
      prescriptions: patient.prescriptions.map(p => ({
        id: p.id,
        code: p.code,
        date: p.createdAt,
        doctor: p.doctor?.fullName || 'Không rõ',
        diagnosis: p.diagnosis || 'Không rõ',
        status: p.status,
        itemCount: p.items?.length || 0
      })),

      // Xét nghiệm
      tests: patient.labTests.map(l => ({
        id: l.id,
        name: l.testName,
        date: l.date,
        doctor: l.doctorName,
        result: l.result,
        status: l.statusType
      }))
    };

    return {
      success: true,
      data: {
        doctorInfo: {
          name: doctor.fullName,
          specialty: doctor.doctorProfile?.specialty?.name || doctor.doctorProfile?.department?.name || null,
          avatar: doctor.avatar || `https://ui-avatars.com/api/?name=${doctor.fullName.replace(/ /g, '+')}&background=172554&color=fff`
        },
        patient: patientData
      }
    };
  } catch (error) {
    console.error('Lỗi lấy chi tiết bệnh nhân:', error);
    return { success: false, message: 'Lỗi server' };
  }
}