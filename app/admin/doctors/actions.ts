'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import bcrypt from 'bcryptjs';
import {
  generateUniqueDoctorCode,
  isUniqueConstraintError,
  normalizeCodeInput,
  withUniqueCodeRetry,
} from '@/lib/code-generator';

export async function getDoctors(filters?: { search?: string, specialty?: string, status?: string }) {
  try {
    const cookieStore = await cookies();
    const userRole = cookieStore.get('user_role')?.value;

    if (userRole !== 'admin') {
      return { success: false, message: 'Không có quyền truy cập' };
    }

    const whereClause: any = { role: 'DOCTOR' };

    // Tìm kiếm (Tên, Mã, SĐT)
    if (filters?.search) {
      whereClause.OR = [
        { fullName: { contains: filters.search } },
        { phone: { contains: filters.search } },
        { doctorProfile: { doctorCode: { contains: filters.search } } }
      ];
    }

    // Lọc khoa và trạng thái thông qua bảng phụ DoctorProfile
    const profileFilter: any = {};
    let hasProfileFilter = false;

    if (filters?.specialty) {
      profileFilter.specialty = { name: filters.specialty };
      hasProfileFilter = true;
    }
    
    if (filters?.status) {
      profileFilter.status = filters.status;
      hasProfileFilter = true;
    }

    if (hasProfileFilter) {
      whereClause.doctorProfile = {
        ...whereClause.doctorProfile,
        ...profileFilter
      };
    }

    const doctors = await prisma.user.findMany({
      where: whereClause,
      include: {
        doctorProfile: {
          include: {
            specialty: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    return { success: true, data: doctors };
  } catch (error) {
    console.error("Lỗi lấy danh sách bác sĩ:", error);
    return { success: false, message: 'Lỗi máy chủ' };
  }
}

export async function getDoctorSpecialties() {
  try {
    const specialties = await prisma.specialty.findMany({
      select: { name: true }
    });
    return { success: true, data: specialties.map(s => s.name).filter(Boolean) };
  } catch (error) {
    return { success: false, data: [] };
  }
}

export async function createDoctor(data: any) {
  try {
    const cookieStore = await cookies();
    if (cookieStore.get('user_role')?.value !== 'admin') {
      return { success: false, message: 'Không có quyền truy cập' };
    }

    // Validate email/phone duplicate
    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [
          { email: data.email },
          { phone: data.phone }
        ]
      }
    });

    if (existingUser) {
      return { success: false, message: 'Email hoặc Số điện thoại đã được sử dụng!' };
    }

    const manualCode = normalizeCodeInput(data.doctorCode);
    if (manualCode) {
      const existingCode = await prisma.doctorProfile.findUnique({
        where: { doctorCode: manualCode }
      });

      if (existingCode) {
        return { success: false, message: 'Mã bác sĩ đã tồn tại!' };
      }
    }

    // Default password is their phone number
    const hashedPassword = await bcrypt.hash(data.phone, 10);

    const createWithCode = async (doctorCode: string) =>
      prisma.$transaction(async (tx) => {
        let specialtyRecord = null;
        if (data.specialty) {
          specialtyRecord = await tx.specialty.findFirst({
            where: { name: data.specialty }
          });
          if (!specialtyRecord) {
            specialtyRecord = await tx.specialty.create({
              data: { name: data.specialty }
            });
          }
        }

        const user = await tx.user.create({
          data: {
            fullName: data.fullName,
            email: data.email || `bs_${doctorCode.toLowerCase()}@medicare.local`,
            phone: data.phone,
            passwordHash: hashedPassword,
            role: 'DOCTOR'
          }
        });

        await tx.doctorProfile.create({
          data: {
            userId: user.id,
            doctorCode,
            specialtyId: specialtyRecord?.id || null,
            degree: data.degree,
            experience: data.experience || 'Chưa cập nhật',
            status: 'Hoạt động', // Đang làm việc / Hoạt động
            certificateNumber: data.certificateNumber || null,
          }
        });

        return user;
      });

    // Create user and profile in a transaction (tự sinh mã BS ngẫu nhiên 6 số duy nhất nếu Admin để trống)
    const newDoctor = manualCode
      ? await createWithCode(manualCode)
      : await withUniqueCodeRetry(
          () => generateUniqueDoctorCode(prisma),
          (code) => createWithCode(code),
          'doctorCode'
        );

    return { success: true, data: newDoctor, message: 'Thêm bác sĩ thành công' };
  } catch (error) {
    if (isUniqueConstraintError(error, 'doctorCode')) {
      return { success: false, message: 'Mã bác sĩ đã tồn tại!' };
    }
    if (isUniqueConstraintError(error, 'email')) {
      return { success: false, message: 'Email đã được sử dụng!' };
    }
    console.error("Lỗi thêm bác sĩ:", error);
    return { success: false, message: 'Lỗi máy chủ khi tạo bác sĩ' };
  }
}

export async function getDoctorById(id: number) {
  try {
    const doctor = await prisma.user.findUnique({
      where: { id, role: 'DOCTOR' },
      include: {
        doctorProfile: {
          include: {
            specialty: true
          }
        }
      }
    });

    if (!doctor) return { success: false, message: 'Không tìm thấy bác sĩ' };

    return { success: true, data: doctor };
  } catch (error) {
    console.error("Lỗi lấy thông tin bác sĩ:", error);
    return { success: false, message: 'Lỗi máy chủ' };
  }
}

export async function updateDoctor(id: number, data: any) {
  try {
    const cookieStore = await cookies();
    if (cookieStore.get('user_role')?.value !== 'admin') {
      return { success: false, message: 'Không có quyền truy cập' };
    }

    // Check code duplication for other doctors
    const cleanedDoctorCode = normalizeCodeInput(data.doctorCode);
    if (cleanedDoctorCode) {
      const existingCode = await prisma.doctorProfile.findFirst({
        where: { doctorCode: cleanedDoctorCode, userId: { not: id } }
      });
      if (existingCode) return { success: false, message: 'Mã bác sĩ đã tồn tại!' };
    }

    await prisma.$transaction(async (tx) => {
      let specialtyRecord = null;
      if (data.specialty) {
        specialtyRecord = await tx.specialty.findFirst({
          where: { name: data.specialty }
        });
        if (!specialtyRecord) {
          specialtyRecord = await tx.specialty.create({
            data: { name: data.specialty }
          });
        }
      }

      await tx.user.update({
        where: { id },
        data: {
          fullName: data.fullName,
          phone: data.phone,
          email: data.email,
        }
      });

      await tx.doctorProfile.update({
        where: { userId: id },
        data: {
          ...(cleanedDoctorCode ? { doctorCode: cleanedDoctorCode } : {}),
          specialtyId: specialtyRecord?.id || null,
          degree: data.degree,
          experience: data.experience,
          certificateNumber: data.certificateNumber
        }
      });
    });

    return { success: true, message: 'Cập nhật thành công' };
  } catch (error) {
    if (isUniqueConstraintError(error, 'doctorCode')) {
      return { success: false, message: 'Mã bác sĩ đã tồn tại!' };
    }
    console.error("Lỗi cập nhật bác sĩ:", error);
    return { success: false, message: 'Lỗi máy chủ khi cập nhật' };
  }
}

export async function updateDoctorStatus(id: number, status: string) {
  try {
    const cookieStore = await cookies();
    if (cookieStore.get('user_role')?.value !== 'admin') {
      return { success: false, message: 'Không có quyền truy cập' };
    }

    await prisma.doctorProfile.update({
      where: { userId: id },
      data: { status }
    });

    return { success: true, message: 'Cập nhật trạng thái thành công' };
  } catch (error) {
    console.error("Lỗi cập nhật trạng thái:", error);
    return { success: false, message: 'Lỗi máy chủ' };
  }
}