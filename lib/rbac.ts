/**
 * ============================================================================
 * CHÍNH SÁCH PHÂN QUYỀN TẬP TRUNG THEO VAI TRÒ (RBAC - OWASP A01)
 * ============================================================================
 * Tách riêng logic đánh giá quyền truy cập route thành hàm thuần (pure function)
 * để:
 * 1. Next.js Middleware (`middleware.ts`) gọi trực tiếp cho mọi HTTP request.
 * 2. Bộ kiểm thử bảo mật (`scripts/security.test.mjs`) có thể kiểm chứng độc lập
 *    toàn bộ ma trận phân quyền cho 5 nhóm vai trò.
 */

import type { SessionPayload, SessionRole } from '@/lib/session';

/** Bảng ánh xạ tiền tố đường dẫn -> vai trò được phép truy cập */
export const PROTECTED_ROUTE_RULES: ReadonlyArray<{
  prefix: string;
  allowedRoles: readonly SessionRole[];
}> = [
  { prefix: '/patient', allowedRoles: ['patient'] },
  { prefix: '/doctor', allowedRoles: ['doctor'] },
  { prefix: '/receptionist', allowedRoles: ['receptionist'] },
  { prefix: '/admin', allowedRoles: ['admin'] },
  { prefix: '/coordinator', allowedRoles: ['coordinator', 'admin'] },
];

/** Trang chủ làm việc mặc định của từng vai trò */
export const ROLE_HOME_PATH: Record<SessionRole, string> = {
  patient: '/patient/dashboard',
  doctor: '/doctor/dashboard',
  receptionist: '/receptionist/dashboard',
  admin: '/admin/dashboard',
  coordinator: '/coordinator/dashboard',
};

export type RouteAccessDecision =
  | { action: 'allow' }
  | { action: 'redirect'; destination: string; reason: 'UNAUTHENTICATED' | 'FORBIDDEN_ROLE' };

/**
 * Đánh giá quyền truy cập một đường dẫn dựa trên phiên đã xác thực chữ ký.
 * - Nếu route không nằm trong danh sách bảo vệ (ví dụ `/landing`, `/login`) -> cho qua.
 * - Nếu route cần bảo vệ mà chưa có phiên hợp lệ -> chuyển về `/login?redirect=<pathname>`.
 * - Nếu có phiên nhưng sai vai trò (ví dụ `patient` truy cập `/admin/users`) -> chặn và đưa về dashboard đúng vai trò.
 */
export function evaluateRouteAccess(
  pathname: string,
  session: SessionPayload | null
): RouteAccessDecision {
  const matchedRule = PROTECTED_ROUTE_RULES.find(
    (rule) => pathname === rule.prefix || pathname.startsWith(`${rule.prefix}/`)
  );

  // Route công khai
  if (!matchedRule) {
    return { action: 'allow' };
  }

  // Chưa đăng nhập hoặc cookie phiên bị giả mạo/hết hạn
  if (!session) {
    const safeRedirect = encodeURIComponent(pathname);
    return {
      action: 'redirect',
      destination: `/login?redirect=${safeRedirect}`,
      reason: 'UNAUTHENTICATED',
    };
  }

  // Đã đăng nhập nhưng truy cập chéo khu vực của vai trò khác (Privilege Escalation)
  if (!matchedRule.allowedRoles.includes(session.role)) {
    return {
      action: 'redirect',
      destination: ROLE_HOME_PATH[session.role] || '/login',
      reason: 'FORBIDDEN_ROLE',
    };
  }

  return { action: 'allow' };
}
