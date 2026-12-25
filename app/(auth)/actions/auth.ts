// app/actions/auth.ts
'use server';

import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { cookies } from 'next/headers';
import {
  createSessionToken,
  getSessionCookieOptions,
  SESSION_COOKIE_NAME,
} from '@/lib/session';

// Tự định nghĩa kiểu để chống lỗi TypeScript
export type UserRole = 'PATIENT' | 'DOCTOR' | 'ADMIN' | 'RECEPTIONIST';

const ALLOWED_DEMO_ROLES: readonly UserRole[] = ['PATIENT', 'DOCTOR', 'RECEPTIONIST', 'ADMIN'];

const DEMO_ACCOUNT_DEFAULTS: Record<UserRole, { fullName: string; email: string }> = {
  PATIENT: { fullName: 'Nguyễn Văn An (Demo)', email: 'benhnhan.demo@medicare.vn' },
  DOCTOR: { fullName: 'BS. Trần Minh Khang (Demo)', email: 'bacsi.demo@medicare.vn' },
  RECEPTIONIST: { fullName: 'Lê Thị Hương (Lễ tân Demo)', email: 'letan.demo@medicare.vn' },
  ADMIN: { fullName: 'Quản trị viên Hệ thống (Demo)', email: 'admin.demo@medicare.vn' },
};

/**
 * Chỉ bật Đăng nhập nhanh (Demo Hội đồng) ở môi trường phát triển
 * hoặc khi cấu hình tường minh ENABLE_DEMO_LOGIN=true.
 * Trên production mặc định TẮT để đảm bảo bảo mật (OWASP A05/A07).
 */
function isDemoLoginEnabled(): boolean {
  if (process.env.ENABLE_DEMO_LOGIN === 'false') return false;
  if (process.env.ENABLE_DEMO_LOGIN === 'true') return true;
  return process.env.NODE_ENV !== 'production';
}

// 1. HÀM ĐĂNG KÝ (ĐÃ VÁ LỖ HỔNG CHIẾM ĐOẠT TÀI KHOẢN - OWASP A07 & LEO THANG ĐẶC QUYỀN - OWASP A01)
export async function registerUser(fullName: string, email: string, password: string, roleInput: UserRole) {
  try {
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedName = fullName.trim();

    // Kiểm tra dữ liệu đầu vào cơ bản
    if (!normalizedName || !normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return { success: false, message: 'Vui lòng nhập họ tên và địa chỉ email hợp lệ.' };
    }
    if (!password || password.length < 6) {
      return { success: false, message: 'Mật khẩu phải có ít nhất 6 ký tự.' };
    }

    // BẢO MẬT (OWASP A01 - Privilege Escalation):
    // Form đăng ký công khai chỉ được phép tạo tài khoản PATIENT,
    // không cho phép người dùng tự truyền roleInput = 'ADMIN' / 'DOCTOR' / 'RECEPTIONIST'.
    const safeRole: UserRole = roleInput === 'PATIENT' ? 'PATIENT' : 'PATIENT';

    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail }
    });

    // BẢO MẬT (OWASP A07 - Account Takeover):
    // Tuyệt đối KHÔNG ghi đè mật khẩu của tài khoản đã tồn tại theo email khi chưa xác minh
    // quyền sở hữu (OTP / link xác thực email). Nếu email đã tồn tại -> từ chối đăng ký.
    if (existingUser) {
      return {
        success: false,
        message: 'Email này đã được đăng ký trong hệ thống. Vui lòng đăng nhập hoặc liên hệ lễ tân để khôi phục tài khoản.'
      };
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Tạo mới tài khoản bệnh nhân (tự thử lại nếu hiếm gặp trùng mã BN trên ràng buộc @unique)
    for (let attempt = 0; attempt < 8; attempt++) {
      const patientCode = `BN${randomInt(100000, 1000000)}`;
      try {
        await prisma.user.create({
          data: {
            fullName: normalizedName,
            email: normalizedEmail,
            passwordHash: hashedPassword,
            role: safeRole,
            patientProfile: {
              create: {
                patientCode
              }
            }
          }
        });
        break;
      } catch (err: any) {
        const target = Array.isArray(err?.meta?.target)
          ? err.meta.target.join(',')
          : String(err?.meta?.target || '');
        if (err?.code === 'P2002' && target.toLowerCase().includes('email')) {
          return {
            success: false,
            message: 'Email này đã được đăng ký trong hệ thống. Vui lòng đăng nhập hoặc liên hệ lễ tân để khôi phục tài khoản.'
          };
        }
        if (err?.code === 'P2002' && attempt < 7) {
          continue;
        }
        throw err;
      }
    }

    return { success: true, message: 'Đăng ký thành công!' };
  } catch (error) {
    console.error('Lỗi đăng ký:', error);
    return { success: false, message: 'Lỗi hệ thống, vui lòng thử lại sau.' };
  }
}

// 2. HÀM ĐĂNG NHẬP (CẤP COOKIE PHIÊN CÓ CHỮ KÝ HMAC-SHA256)
export async function loginUser(email: string, password: string, loginRole: UserRole) {
  try {
    const user = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() }
    });
    
    if (!user) {
      return { success: false, message: 'Email hoặc mật khẩu không chính xác!' };
    }

    // Chặn tài khoản đã bị khóa/vô hiệu hóa
    if (user.status && user.status !== 'Hoạt động') {
      return { success: false, message: 'Tài khoản hiện đang bị tạm khóa. Vui lòng liên hệ quản trị viên.' };
    }

    // So sánh quyền người dùng chọn với quyền trong Database
    if (user.role !== loginRole) {
      const roleName = loginRole === 'ADMIN' ? 'Quản trị viên' : loginRole === 'DOCTOR' ? 'Bác sĩ' : loginRole === 'RECEPTIONIST' ? 'Lễ tân' : 'Bệnh nhân';
      return { success: false, message: `Tài khoản này không có quyền truy cập với vai trò ${roleName}!` };
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return { success: false, message: 'Email hoặc mật khẩu không chính xác!' };
    }

    // BẢO MẬT (OWASP A07): Tạo token phiên đã ký HMAC-SHA256 chứa { uid, role, exp }
    const signedSession = await createSessionToken(user.id, user.role);
    const cookieOpts = getSessionCookieOptions();

    // Set cookie sau khi đăng nhập (chuẩn hóa path: '/', sameSite: 'lax', httpOnly: true)
    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE_NAME, signedSession, cookieOpts);
    cookieStore.set('user_role', user.role.toLowerCase(), cookieOpts);
    cookieStore.set('user_id', user.id.toString(), cookieOpts);

    // Trả về role chữ thường để Next.js điều hướng (patient, doctor, admin)
    return { success: true, role: user.role.toLowerCase(), name: user.fullName };
  } catch (error) {
    console.error('Lỗi đăng nhập:', error);
    return { success: false, message: 'Lỗi hệ thống, vui lòng thử lại sau.' };
  }
}

// 3. HÀM ĐĂNG XUẤT (XOÁ TRIỆT ĐỂ CẢ COOKIE PHIÊN ĐÃ KÝ VÀ COOKIE ĐỊNH DANH)
export async function logoutUser() {
  try {
    const cookieStore = await cookies();
    
    cookieStore.delete(SESSION_COOKIE_NAME);
    cookieStore.delete('user_id');
    cookieStore.delete('user_role');
    cookieStore.delete('auth_token');
    cookieStore.delete('token');

    // Ghi đè để xoá triệt để với đầy đủ thuộc tính cookie khớp lúc tạo (HTTPS/Vercel)
    const expired = {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax' as const,
      path: '/',
      maxAge: 0,
      expires: new Date(0),
    };
    cookieStore.set(SESSION_COOKIE_NAME, '', expired);
    cookieStore.set('user_id', '', expired);
    cookieStore.set('user_role', '', expired);

    return { success: true, message: 'Đăng xuất thành công' };
  } catch (error) {
    console.error('Lỗi khi đăng xuất:', error);
    return { success: false, message: 'Lỗi hệ thống khi đăng xuất' };
  }
}

// 4. HÀM ĐĂNG NHẬP NHANH CHO DEMO HỘI ĐỒNG (CHỈ BẬT Ở CHẾ ĐỘ DEMO/DEV - VẪN KÝ PHIÊN HMAC-SHA256 & ÁP DỤNG ĐỦ RBAC)
export async function demoLogin(role: UserRole) {
  try {
    if (!isDemoLoginEnabled()) {
      return {
        success: false,
        message: 'Chức năng đăng nhập nhanh chỉ khả dụng ở chế độ Demo.'
      };
    }

    if (!ALLOWED_DEMO_ROLES.includes(role)) {
      return { success: false, message: 'Vai trò demo không hợp lệ.' };
    }

    // Ưu tiên lấy tài khoản hoạt động có sẵn dữ liệu trong DB cho vai trò tương ứng
    let user = null;
    if (role === 'DOCTOR') {
      user = await prisma.user.findFirst({
        where: { role: 'DOCTOR', status: 'Hoạt động', doctorProfile: { isNot: null } },
        orderBy: { id: 'asc' }
      });
    } else if (role === 'PATIENT') {
      user = await prisma.user.findFirst({
        where: { role: 'PATIENT', status: 'Hoạt động', patientProfile: { isNot: null } },
        orderBy: { id: 'asc' }
      });
    }

    if (!user) {
      user = await prisma.user.findFirst({
        where: { role, status: 'Hoạt động' },
        orderBy: { id: 'asc' }
      });
    }

    // Nếu DB chưa có tài khoản nào cho vai trò này -> tự khởi tạo tài khoản demo mặc định
    if (!user) {
      const defaults = DEMO_ACCOUNT_DEFAULTS[role];
      const existingByEmail = await prisma.user.findUnique({
        where: { email: defaults.email }
      });

      if (existingByEmail && existingByEmail.role === role) {
        user = existingByEmail;
      } else {
        const salt = await bcrypt.genSalt(10);
        const passwordHash = await bcrypt.hash('Demo@123456', salt);
        const demoEmail = existingByEmail
          ? `${role.toLowerCase()}.demo.${Date.now()}@medicare.vn`
          : defaults.email;

        for (let attempt = 0; attempt < 8; attempt++) {
          try {
            user = await prisma.user.create({
              data: {
                fullName: defaults.fullName,
                email: demoEmail,
                passwordHash,
                role,
                status: 'Hoạt động',
                ...(role === 'PATIENT'
                  ? {
                      patientProfile: {
                        create: {
                          patientCode: `BN${randomInt(100000, 1000000)}`
                        }
                      }
                    }
                  : {}),
                ...(role === 'DOCTOR'
                  ? {
                      doctorProfile: {
                        create: {
                          experience: '5 năm kinh nghiệm',
                          doctorCode: `BS${randomInt(100000, 1000000)}`
                        }
                      }
                    }
                  : {})
              }
            });
            break;
          } catch (err: any) {
            if (err?.code === 'P2002' && attempt < 7) continue;
            throw err;
          }
        }
        if (!user) throw new Error('Không thể khởi tạo tài khoản demo.');
      }
    }

    // Vẫn cấp token phiên đã ký HMAC-SHA256 giống đăng nhập chuẩn (OWASP A07)
    const signedSession = await createSessionToken(user.id, user.role);
    const cookieOpts = getSessionCookieOptions();

    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE_NAME, signedSession, cookieOpts);
    cookieStore.set('user_role', user.role.toLowerCase(), cookieOpts);
    cookieStore.set('user_id', user.id.toString(), cookieOpts);

    return {
      success: true,
      role: user.role.toLowerCase(),
      name: user.fullName,
      email: user.email
    };
  } catch (error) {
    console.error('Lỗi đăng nhập nhanh demo:', error);
    return { success: false, message: 'Không thể đăng nhập nhanh lúc này. Vui lòng thử lại.' };
  }
}
