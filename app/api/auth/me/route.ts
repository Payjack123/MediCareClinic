import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const cookieStore = await cookies();

    // BẢO MẬT (OWASP A07): Ưu tiên xác thực chữ ký HMAC-SHA256 từ cookie medicare_session
    // để ngăn kẻ tấn công sửa cookie `user_id` sang ID của người dùng khác.
    const signedToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(signedToken);
    if (!session) {
      return NextResponse.json({ isLoggedIn: false, user: null });
    }

    const user = await prisma.user.findUnique({
      where: { id: session.uid },
      select: {
        id: true,
        fullName: true,
        phone: true,
        role: true,
        status: true,
        avatar: true,
        doctorProfile: {
          select: {
            specialty: {
              select: { name: true }
            },
            department: {
              select: { name: true }
            }
          }
        }
      }
    });

    // Từ chối nếu tài khoản đã bị xóa hoặc bị khóa
    if (!user || (user.status && user.status !== 'Hoạt động')) {
      return NextResponse.json({ isLoggedIn: false, user: null });
    }

    return NextResponse.json({
      isLoggedIn: true,
      user: {
        id: user.id,
        fullName: user.fullName,
        phone: user.phone,
        role: user.role,
        avatar: user.avatar,
        specialty:
          user.doctorProfile?.specialty?.name?.trim() ||
          user.doctorProfile?.department?.name?.trim() ||
          null,
      }
    });
  } catch (error) {
    console.error('Error fetching /api/auth/me:', error);
    return NextResponse.json({ isLoggedIn: false, user: null }, { status: 500 });
  }
}

