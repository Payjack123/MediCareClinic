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

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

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
  const response = NextResponse.next();
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  return response;
}

/** Chỉ áp dụng Middleware cho các khu vực phân quyền cần bảo vệ */
export const config = {
  matcher: [
    '/patient/:path*',
    '/doctor/:path*',
    '/receptionist/:path*',
    '/admin/:path*',
    '/coordinator/:path*',
  ],
};
