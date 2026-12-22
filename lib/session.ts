/**
 * ============================================================================
 * MODULE QUẢN LÝ PHIÊN ĐĂNG NHẬP AN TOÀN (HMAC-SHA256 SIGNED SESSION)
 * ============================================================================
 * Mục đích bảo mật (OWASP A07 - Identification & Authentication Failures):
 * - Thay vì chỉ tin vào cookie `user_id` dạng số nguyên thuần (dễ bị sửa thành
 *   ID người khác để giả mạo - IDOR / Session Tampering), hệ thống cấp thêm
 *   cookie `medicare_session` có chữ ký số HMAC-SHA256.
 * - Dùng Web Crypto API (`crypto.subtle`) để chạy thống nhất trên cả Node.js
 *   (Server Actions, Route Handlers) và Edge Runtime (Next.js Middleware).
 * - Cấu trúc token: `<base64url(payloadJSON)>.<base64url(HMAC_SHA256_signature)>`
 */

export const SESSION_COOKIE_NAME = 'medicare_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 ngày

export type SessionRole = 'patient' | 'doctor' | 'receptionist' | 'admin' | 'coordinator';

export interface SessionPayload {
  /** ID người dùng trong bảng users */
  uid: number;
  /** Vai trò chuẩn hóa chữ thường (patient | doctor | receptionist | admin | coordinator) */
  role: SessionRole;
  /** Thời điểm hết hạn (Unix timestamp tính bằng giây) */
  exp: number;
}

const VALID_ROLES = new Set<string>(['patient', 'doctor', 'receptionist', 'admin', 'coordinator']);

/**
 * Lấy khóa bí mật ký phiên từ biến môi trường SESSION_SECRET.
 * Lưu ý khi triển khai production: BẮT BUỘC cấu hình SESSION_SECRET ngẫu nhiên >= 32 ký tự.
 */
function getSessionSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    'medicare-clinic-dev-session-secret-change-in-production'
  );
}

/** Mã hóa chuỗi UTF-8 hoặc mảng byte sang Base64URL (an toàn cho Cookie/HTTP Header) */
function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** Giải mã Base64URL về mảng byte */
function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/** Nạp khóa HMAC-SHA256 cho Web Crypto API */
async function importHmacKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/**
 * So sánh 2 mảng byte theo thời gian hằng (constant-time comparison)
 * để chống tấn công đo thời gian (Timing Attack) khi đối chiếu chữ ký.
 */
function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Tạo chuỗi token phiên đã ký HMAC-SHA256.
 * @param userId ID người dùng (số nguyên dương)
 * @param role   Vai trò người dùng (không phân biệt hoa/thường)
 * @param ttlSeconds Thời hạn sống của phiên (mặc định 7 ngày)
 */
export async function createSessionToken(
  userId: number,
  role: string,
  ttlSeconds = SESSION_TTL_SECONDS
): Promise<string> {
  const normalizedRole = role.toLowerCase();
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new Error('Invalid userId for session token');
  }
  if (!VALID_ROLES.has(normalizedRole)) {
    throw new Error(`Invalid role for session token: ${role}`);
  }

  const payload: SessionPayload = {
    uid: userId,
    role: normalizedRole as SessionRole,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };

  const enc = new TextEncoder();
  const payloadB64 = toBase64Url(enc.encode(JSON.stringify(payload)));
  const key = await importHmacKey(getSessionSecret());
  const sigBuf = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));

  return `${payloadB64}.${sigB64}`;
}

/**
 * Xác thực token phiên:
 * 1. Kiểm tra đúng định dạng 2 phần `<payload>.<signature>`.
 * 2. Tính lại chữ ký HMAC-SHA256 và so sánh hằng thời gian -> phát hiện mọi hành vi sửa cookie.
 * 3. Kiểm tra hạn sử dụng (`exp`), kiểu dữ liệu `uid` (nguyên dương) và `role` hợp lệ.
 * Trả về `SessionPayload` nếu hợp lệ, ngược lại trả về `null`.
 */
export async function verifySessionToken(
  token: string | undefined | null,
  nowEpochSeconds = Math.floor(Date.now() / 1000)
): Promise<SessionPayload | null> {
  if (!token || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const providedSig = fromBase64Url(sigB64);
  if (!providedSig) return null;

  const enc = new TextEncoder();
  const key = await importHmacKey(getSessionSecret());
  const expectedSigBuf = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(payloadB64));
  const expectedSig = new Uint8Array(expectedSigBuf);

  // Chặn mọi token bị sửa payload hoặc giả chữ ký
  if (!timingSafeEqualBytes(providedSig, expectedSig)) {
    return null;
  }

  const payloadBytes = fromBase64Url(payloadB64);
  if (!payloadBytes) return null;

  try {
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<SessionPayload>;
    if (
      typeof parsed.uid !== 'number' ||
      !Number.isSafeInteger(parsed.uid) ||
      parsed.uid <= 0 ||
      typeof parsed.role !== 'string' ||
      !VALID_ROLES.has(parsed.role) ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= nowEpochSeconds
    ) {
      return null;
    }
    return {
      uid: parsed.uid,
      role: parsed.role as SessionRole,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

/**
 * Cấu hình cookie chuẩn bảo mật (HttpOnly, SameSite=Lax, Secure trên Production).
 * Mặc định là Session Cookie (không đặt maxAge dài ngày) để khi đóng trình duyệt
 * phiên đăng nhập của mọi vai trò tự kết thúc, không bị tự đăng nhập sẵn ở lần mở sau.
 */
export function getSessionCookieOptions(maxAge?: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    ...(typeof maxAge === 'number' ? { maxAge } : {}),
  };
}
