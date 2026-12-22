import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE_NAME } from '@/lib/session';

/** Xóa sạch toàn bộ cookie phiên đăng nhập (bao gồm cookie đã ký HMAC) */
async function clearAuthCookies() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
  cookieStore.delete('user_id');
  cookieStore.delete('user_role');
  cookieStore.delete('auth_token');
  cookieStore.delete('token');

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
}

/** Chỉ cho phép redirect về đường dẫn nội bộ (chống Open Redirect - OWASP A01) */
function getSafeLogoutRedirect(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/login';
  }
  return raw;
}

export async function POST() {
  await clearAuthCookies();
  return NextResponse.json({ success: true, message: 'Đã đăng xuất tài khoản thành công.' });
}

export async function GET(req: Request) {
  await clearAuthCookies();
  const url = new URL(req.url);
  const redirectTarget = getSafeLogoutRedirect(url.searchParams.get('redirect'));
  return NextResponse.redirect(new URL(redirectTarget, req.url));
}

