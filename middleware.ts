/**
 * ============================================================================
 * NEXT.JS MIDDLEWARE - BẢO VỆ PHIÊN & PHÂN QUYỀN RBAC TẬP TRUNG (OWASP A01/A07)
 * ============================================================================
 * Chặn từ tầng biên (Edge/Route Middleware) trước khi request đi tới Page hoặc
 * Server Component:
 * 1. Đọc cookie `medicare_session` và xác thực chữ ký số HMAC-SHA256 + hạn `exp`.
 * 2. Đối chiếu `session.role` với tiền tố đường dẫn (`/patient`, `/doctor`,
 *    `/receptionist`, `/admin`, `/coordinator`).
 * 3. Nếu cookie bị sửa thủ công (`user_id` hoặc `medicare_session`), chữ ký sẽ
 *    không khớp -> tự động từ chối và chuyển về `/login`.
 */

import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';
import { evaluateRouteAccess } from '@/lib/rbac';

const AUTH_COOKIE_NAMES = [SESSION_COOKIE_NAME, 'user_id', 'user_role', 'auth_token', 'token'] as const;

function clearAuthCookiesOnResponse(response: NextResponse) {
  const expiredOpts = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  };
  for (const name of AUTH_COOKIE_NAMES) {
    response.cookies.set(name, '', expiredOpts);
  }
}

function applySecurityHeaders(response: NextResponse) {
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  return response;
}

function isPrefetchRequest(request: NextRequest): boolean {
  if (
    request.headers.has('next-router-prefetch') ||
    request.headers.has('next-router-segment-prefetch') ||
    request.headers.get('x-middleware-prefetch') === '1'
  ) {
    return true;
  }
  const purpose = `${request.headers.get('purpose') || ''} ${request.headers.get('sec-purpose') || ''}`.toLowerCase();
  return purpose.includes('prefetch');
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Trang chủ gốc và Landing Page luôn bắt đầu ở trạng thái khách chưa đăng nhập
  // (chỉ xóa cookie khi người dùng thực sự truy cập trang, TUYỆT ĐỐI KHÔNG xóa ở request prefetch nền của Next.js)
  if (pathname === '/' || pathname === '/landing') {
    if (isPrefetchRequest(request)) {
      return applySecurityHeaders(NextResponse.next());
    }
    const response =
      pathname === '/'
        ? NextResponse.redirect(new URL('/landing', request.url))
        : NextResponse.next();
    clearAuthCookiesOnResponse(response);
    return applySecurityHeaders(response);
  }

  // 1. Xác thực chữ ký HMAC-SHA256 của cookie phiên
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(token);

  // 2. Kiểm tra phân quyền RBAC theo route
  const decision = evaluateRouteAccess(pathname, session);

  if (decision.action === 'redirect') {
    const targetUrl = new URL(decision.destination, request.url);
    return NextResponse.redirect(targetUrl);
  }

  // 3. Gắn các HTTP Security Headers cơ bản (OWASP A05 - Security Misconfiguration)
  return applySecurityHeaders(NextResponse.next());
}

/** Áp dụng Middleware cho trang chủ/landing (reset phiên khách) và toàn bộ khu vực phân quyền */
export const config = {
  matcher: [
    '/',
    '/landing',
    '/patient/:path*',
    '/doctor/:path*',
    '/receptionist/:path*',
    '/admin/:path*',
    '/coordinator/:path*',
  ],
};
