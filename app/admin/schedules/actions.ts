'use server';

import prisma from '@/lib/prisma';
import { filterClinicsForDoctor } from '@/lib/location-utils';

export async function getDoctors() {
  try {
    const doctors = await prisma.user.findMany({
      where: { role: 'DOCTOR' },
      include: {
        doctorProfile: {
          include: { specialty: true, department: true }
        }
      }
    });

    return {
      success: true,
      doctors: doctors.map(d => ({
        id: d.id,
        name: d.fullName,
        specialtyId: d.doctorProfile?.specialtyId || null,
        specialty: d.doctorProfile?.specialty?.name || d.doctorProfile?.department?.name || null,
        departmentId: d.doctorProfile?.departmentId || null,
        department: d.doctorProfile?.department?.name || null,
        address: d.address || ''
      }))
    };
  } catch (error) {
    console.error('Error fetching doctors:', error);
    return { success: false, doctors: [] };
  }
}

export async function getDoctorSchedules(doctorId: number, month: number, year: number) {
  try {
    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);

    const startStr = `${startDate.getFullYear()}-${String(startDate.getMonth() + 1).padStart(2, '0')}-01`;
    const endStr = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, '0')}-${String(endDate.getDate()).padStart(2, '0')}`;

    const schedules = await prisma.doctorSchedule.findMany({
      where: {
        doctorId,
        date: {
          gte: startStr,
          lte: endStr
        }
      },
      orderBy: { date: 'asc' }
    });

    return { success: true, schedules: schedules.map(s => {
      let parsedTimeSlots = [];
      try {
        parsedTimeSlots = typeof s.timeSlots === 'string' ? JSON.parse(s.timeSlots) : s.timeSlots;
      } catch (e) {
        parsedTimeSlots = [];
      }
      return {
        id: s.id,
        date: s.date,
        clinicId: s.clinicId,
        timeSlots: Array.isArray(parsedTimeSlots) ? parsedTimeSlots : []
      };
    })};
  } catch (error) {
    console.error('Error fetching schedules:', error);
    return { success: false, schedules: [] };
  }
}

export async function getClinics() {
  try {
    const clinics = await prisma.clinic.findMany({
      include: { facility: true, specialty: true, department: true },
      orderBy: [{ facilityId: 'asc' }, { id: 'asc' }]
    });
    return { success: true, clinics };
  } catch (error) {
    console.error('Error fetching clinics:', error);
    return { success: false, clinics: [] };
  }
}

export async function assignSchedule(doctorId: number, date: string, timeSlots: string[], clinicId?: number | null) {
  try {
    const hasClinic = Boolean(clinicId);
    const hasSlots = Array.isArray(timeSlots) && timeSlots.length > 0;

    // Kiểm tra bắt buộc phải chọn đủ cả phòng khám và ca khám
    if (hasClinic && !hasSlots) {
      return { success: false, message: 'Vui lòng chọn ít nhất một ca khám khi đã chọn phòng khám!' };
    }
    if (!hasClinic && hasSlots) {
      return { success: false, message: 'Vui lòng chọn phòng khám trước khi lưu phân công ca khám!' };
    }

    const existing = await prisma.doctorSchedule.findFirst({
      where: { doctorId, date }
    });

    // Cả phòng khám và ca khám đều trống
    if (!hasClinic && !hasSlots) {
      if (existing) {
        await prisma.doctorSchedule.delete({ where: { id: existing.id } });
        return { success: true, message: 'Đã xóa phân công ca khám của ngày đã chọn!' };
      }
      return { success: false, message: 'Vui lòng chọn phòng khám và ít nhất một ca khám trước khi lưu!' };
    }

    const [doctor, clinic] = await Promise.all([
      prisma.user.findUnique({
        where: { id: doctorId },
        include: {
          doctorProfile: {
            include: {
              specialty: true,
              department: true,
              clinics: { select: { id: true } }
            }
          }
        }
      }),
      prisma.clinic.findUnique({
        where: { id: clinicId! },
        include: { facility: true, specialty: true, department: true }
      })
    ]);

    if (!doctor) {
      return { success: false, message: 'Không tìm thấy thông tin bác sĩ!' };
    }
    if (!clinic) {
      return { success: false, message: 'Không tìm thấy phòng khám đã chọn!' };
    }

    const filterCheck = filterClinicsForDoctor(
      [clinic],
      {
        specialtyId: doctor.doctorProfile?.specialtyId || null,
        specialty: doctor.doctorProfile?.specialty?.name || null,
        departmentId: doctor.doctorProfile?.departmentId || null,
        department: doctor.doctorProfile?.department?.name || null,
        address: doctor.address || ''
      },
      { preserveClinicId: existing?.clinicId || null }
    );

    if (!filterCheck.hasSpecialty) {
      return {
        success: false,
        message: 'Bác sĩ chưa được cập nhật chuyên khoa. Vui lòng cập nhật chuyên khoa trước khi phân công phòng khám!'
      };
    }

    if (filterCheck.clinics.length === 0) {
      return {
        success: false,
        message: 'Phòng khám đã chọn không phù hợp với chuyên khoa hoặc khu vực làm việc của bác sĩ!'
      };
    }

    const timeSlotsJson = JSON.stringify(timeSlots);

    if (existing) {
      await prisma.doctorSchedule.update({
        where: { id: existing.id },
        data: { 
          timeSlots: timeSlotsJson,
          clinicId: clinicId!
        }
      });
    } else {
      await prisma.doctorSchedule.create({
        data: {
          doctorId,
          date,
          timeSlots: timeSlotsJson,
          clinicId: clinicId!
        }
      });
    }

    if (
      doctor.doctorProfile &&
      !doctor.doctorProfile.clinics.some((c) => c.id === clinicId!)
    ) {
      await prisma.doctorProfile.update({
        where: { id: doctor.doctorProfile.id },
        data: {
          clinics: {
            connect: { id: clinicId! }
          }
        }
      });
    }

    return { success: true, message: 'Đã lưu phân công ca khám thành công!' };
  } catch (error) {
    console.error('Error assigning schedule:', error);
    return { success: false, message: 'Đã xảy ra lỗi khi lưu phân công.' };
  }
}
