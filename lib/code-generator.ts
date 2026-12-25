import { createHash, randomInt, randomUUID } from 'node:crypto';
import prisma from '@/lib/prisma';
import type { Prisma, PrismaClient } from '@/lib/generated/prisma';

type DbClient = PrismaClient | Prisma.TransactionClient;

/**
 * ============================================================================
 * CƠ CHẾ CHỐNG TRÙNG LẶP MÃ 2 LỚP (DEDUPLICATION)
 * ============================================================================
 * Lớp 1 (Database - MySQL / TiDB):
 *   - Các cột mã định danh được gắn ràng buộc `@unique` / `@@unique` trong
 *     `prisma/schema.prisma`.
 *   - Nếu 2 request chạy song song (race condition) cùng ghi 1 mã giống nhau,
 *     DB sẽ từ chối bản ghi thứ 2 và Prisma ném lỗi mã `P2002`.
 *
 * Lớp 2 (Application - `isUniqueConstraintError` + `withUniqueCodeRetry`):
 *   - Trước khi ghi: hàm `generateUnique*Code()` kiểm tra trước qua `findUnique`.
 *   - Lúc ghi vào DB: bọc trong `withUniqueCodeRetry()` để nếu hiếm gặp `P2002`
 *     trên đúng cột mã (`fieldHint`), hệ thống tự động sinh mã mới và ghi lại
 *     tối đa `maxAttempts` lần (mặc định 8 lần), không nuốt lỗi trùng cột khác
 *     như `email` hay `appointmentId`.
 * ============================================================================
 */

/**
 * Kiểm tra xem lỗi Prisma có phải lỗi vi phạm ràng buộc `@unique` (`P2002`)
 * trên đúng cột mã cần xử lý (`fieldHint`) hay không.
 * Hỗ trợ khớp cả camelCase (VD: `serviceCode`) lẫn snake_case (`service_code`).
 */
export function isUniqueConstraintError(error: unknown, fieldHint?: string): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; meta?: { target?: string | string[] }; message?: string };
  if (err.code !== 'P2002') return false;
  if (!fieldHint) return true;

  const target = err.meta?.target;
  const hintLower = fieldHint.toLowerCase();
  const snakeHint = fieldHint.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`).toLowerCase();

  if (typeof target === 'string') {
    const t = target.toLowerCase();
    return t.includes(hintLower) || t.includes(snakeHint);
  }
  if (Array.isArray(target)) {
    return target.some((item) => {
      const t = String(item).toLowerCase();
      return t.includes(hintLower) || t.includes(snakeHint);
    });
  }
  return true;
}

/**
 * Vòng lặp Lớp 2: sinh mã -> ghi vào DB -> nếu trúng lỗi trùng `P2002` trên
 * đúng cột `fieldHint` thì tăng `attempt` để sinh mã khác và thử lại (tối đa 8 lần).
 * Nếu `P2002` xảy ra ở cột khác (VD: trùng email) sẽ ném lỗi ngay để báo người dùng.
 */
export async function withUniqueCodeRetry<T>(
  generateCode: (attempt: number) => Promise<string> | string,
  writeWithCode: (code: string, attempt: number) => Promise<T>,
  fieldHint?: string,
  maxAttempts = 8
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const code = await generateCode(attempt);
    try {
      return await writeWithCode(code, attempt);
    } catch (error) {
      lastError = error;
      if (isUniqueConstraintError(error, fieldHint) && attempt < maxAttempts - 1) {
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

// Lấy ngày/tháng/năm theo múi giờ Việt Nam (UTC+7) để tránh lệch ngày trên server UTC
function getVietnamDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const yy = parts.find((p) => p.type === 'year')?.value || '26';
  const mm = parts.find((p) => p.type === 'month')?.value || '01';
  const dd = parts.find((p) => p.type === 'day')?.value || '01';
  return { yy, mm, dd, yymm: `${yy}${mm}`, yymmdd: `${yy}${mm}${dd}` };
}

// Quét danh sách mã hiện có để tìm số thứ tự lớn nhất (dưới ngưỡng maxCap) cho chế độ tăng dần
function extractMaxSequence(codes: Array<string | null | undefined>, regex: RegExp, maxCap = Number.MAX_SAFE_INTEGER): number {
  let max = 0;
  for (const code of codes) {
    if (!code) continue;
    const match = regex.exec(code.trim());
    if (!match) continue;
    const num = Number.parseInt(match[1], 10);
    if (Number.isFinite(num) && num < maxCap && num > max) {
      max = num;
    }
  }
  return max;
}

// Chuẩn hóa mã người dùng nhập tay (xóa khoảng trắng đầu/cuối và viết HOA)
export function normalizeCodeInput(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

// Mã lịch khám: băm SHA-256 từ `bookedById:requestId` (idempotency chống đặt trùng) -> LH + 8 ký tự HEX (VD: LH8F3A1C9E)
export function generateAppointmentCode(bookedById: number, requestId?: string): string {
  const reqId = requestId || randomUUID();
  return `LH${createHash('sha256')
    .update(`${bookedById}:${reqId}`)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase()}`;
}

/**
 * Sinh Mã Bệnh nhân duy nhất (`PatientProfile.patientCode` - `@unique`):
 * Thống nhất 1 công thức duy nhất toàn hệ thống: `BN` + 6 chữ số ngẫu nhiên an toàn (`crypto.randomInt`),
 * không lộ tổng số bệnh nhân; kết hợp `withUniqueCodeRetry` tự thử lại nếu DB báo trùng `P2002`.
 */
export async function generateUniquePatientCode(client: DbClient = prisma): Promise<string> {
  for (let i = 0; i < 15; i++) {
    const candidate = `BN${randomInt(100000, 1000000)}`;
    const existing = await client.patientProfile.findUnique({
      where: { patientCode: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }

  return `BN${randomInt(100000, 1000000)}`;
}

/**
 * Sinh Mã Bác sĩ duy nhất (`DoctorProfile.doctorCode` - `@unique`):
 * Thống nhất 1 công thức duy nhất toàn hệ thống: `BS` + 6 chữ số ngẫu nhiên an toàn (`crypto.randomInt`),
 * kết hợp `withUniqueCodeRetry` tự thử lại nếu DB báo trùng `P2002`.
 */
export async function generateUniqueDoctorCode(client: DbClient = prisma): Promise<string> {
  for (let i = 0; i < 15; i++) {
    const candidate = `BS${randomInt(100000, 1000000)}`;
    const existing = await client.doctorProfile.findUnique({
      where: { doctorCode: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }

  return `BS${randomInt(100000, 1000000)}`;
}

// Sinh Mã Hồ sơ bệnh án duy nhất (`Examination.recordCode` - `@unique`): `BA-<YYMM>-0001` (tăng dần theo tháng)
export async function generateUniqueRecordCode(
  client: DbClient = prisma,
  date = new Date(),
  attempt = 0
): Promise<string> {
  const { yymm } = getVietnamDateParts(date);
  const prefix = `BA-${yymm}-`;

  if (attempt === 0) {
    const existingMonth = await client.examination.findMany({
      where: { recordCode: { startsWith: prefix } },
      select: { recordCode: true },
    });
    const maxSeq = extractMaxSequence(
      existingMonth.map((e) => e.recordCode),
      new RegExp(`^BA-${yymm}-(\\d+)$`, 'i')
    );
    const candidate = `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
    const dup = await client.examination.findUnique({
      where: { recordCode: candidate },
      select: { id: true },
    });
    if (!dup) return candidate;
  }

  for (let i = 0; i < 15; i++) {
    const candidate = `${prefix}${randomInt(1000, 10000)}${attempt > 2 ? randomInt(10, 100) : ''}`;
    const dup = await client.examination.findUnique({
      where: { recordCode: candidate },
      select: { id: true },
    });
    if (!dup) return candidate;
  }

  return `${prefix}${Date.now().toString().slice(-6)}${randomInt(10, 100)}`;
}

// Sinh Mã Phiếu xét nghiệm duy nhất (`LabTest.testCode` - `@unique`): `XN-<YYMM>-0001` (tăng dần theo tháng)
export async function generateUniqueLabTestCode(
  client: DbClient = prisma,
  date = new Date(),
  attempt = 0
): Promise<string> {
  const { yymm } = getVietnamDateParts(date);
  const prefix = `XN-${yymm}-`;

  if (attempt === 0) {
    const existingMonth = await client.labTest.findMany({
      where: { testCode: { startsWith: prefix } },
      select: { testCode: true },
    });
    const maxSeq = extractMaxSequence(
      existingMonth.map((t) => t.testCode),
      new RegExp(`^XN-${yymm}-(\\d+)$`, 'i')
    );
    const candidate = `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
    const dup = await client.labTest.findUnique({
      where: { testCode: candidate },
      select: { id: true },
    });
    if (!dup) return candidate;
  }

  for (let i = 0; i < 15; i++) {
    const candidate = `${prefix}${randomInt(1000, 10000)}${attempt > 2 ? randomInt(10, 100) : ''}`;
    const dup = await client.labTest.findUnique({
      where: { testCode: candidate },
      select: { id: true },
    });
    if (!dup) return candidate;
  }

  return `${prefix}${Date.now().toString().slice(-6)}${randomInt(10, 100)}`;
}

// Sinh Mã Đơn thuốc duy nhất (`Prescription.code` - `@unique`): `DT-<YYMM>-<4 số ngẫu nhiên>`
export async function generateUniquePrescriptionCode(
  client: DbClient = prisma,
  date = new Date(),
  attempt = 0
): Promise<string> {
  const { yymm } = getVietnamDateParts(date);
  const prefix = `DT-${yymm}-`;

  for (let i = 0; i < 15; i++) {
    const suffix = attempt > 2 ? `${randomInt(10000, 100000)}` : `${randomInt(1000, 10000)}`;
    const candidate = `${prefix}${suffix}`;
    const dup = await client.prescription.findUnique({
      where: { code: candidate },
      select: { id: true },
    });
    if (!dup) return candidate;
  }

  return `${prefix}${Date.now().toString().slice(-6)}${randomInt(10, 100)}`;
}

// Sinh Mã Hóa đơn duy nhất (`Invoice.invoiceCode` - `@unique`): ưu tiên `HD<aptId>`, nếu trùng thêm hậu tố ngẫu nhiên
export async function generateUniqueInvoiceCode(
  client: DbClient = prisma,
  appointmentId?: number,
  attempt = 0
): Promise<string> {
  if (attempt === 0 && appointmentId) {
    const candidate = `HD${String(appointmentId).padStart(3, '0')}`;
    const dup = await client.invoice.findUnique({
      where: { invoiceCode: candidate },
      select: { id: true },
    });
    if (!dup) return candidate;
  }

  const { yymmdd } = getVietnamDateParts();
  for (let i = 0; i < 15; i++) {
    const base = appointmentId ? `${appointmentId}` : yymmdd;
    const candidate = `HD${base}-${randomInt(1000, 10000)}`;
    const dup = await client.invoice.findUnique({
      where: { invoiceCode: candidate },
      select: { id: true },
    });
    if (!dup) return candidate;
  }

  return `HD${yymmdd}-${Date.now().toString().slice(-5)}${randomInt(10, 100)}`;
}

// Sinh Mã Biên lai thanh toán duy nhất (`Invoice.paymentRef` - `@unique`): `BL-<YYMMDD>-<invId 3 số><random 4 số>`
export async function generateUniquePaymentRef(
  client: DbClient = prisma,
  invoiceId: number,
  attempt = 0
): Promise<string> {
  const { yymmdd } = getVietnamDateParts();
  const invPart = String(invoiceId).padStart(3, '0');

  for (let i = 0; i < 15; i++) {
    const rand = attempt > 2 ? randomInt(10000, 100000) : randomInt(1000, 10000);
    const candidate = `BL-${yymmdd}-${invPart}${rand}`;
    const dup = await client.invoice.findUnique({
      where: { paymentRef: candidate },
      select: { id: true },
    });
    if (!dup) return candidate;
  }

  return `BL-${yymmdd}-${invPart}${Date.now().toString().slice(-5)}${randomInt(10, 100)}`;
}

// Sinh Mã Dịch vụ duy nhất (`Service.serviceCode` - `@unique`): tăng dần `DV001`, `DV005`...
export async function generateUniqueServiceCode(
  client: DbClient = prisma,
  attempt = 0
): Promise<string> {
  const all = await client.service.findMany({ select: { serviceCode: true } });
  const maxSeq = extractMaxSequence(all.map((s) => s.serviceCode), /^DV(\d+)$/i, 1000000);
  const startNum = maxSeq + 1 + attempt;

  for (let i = 0; i < 15; i++) {
    const candidate = `DV${String(startNum + i).padStart(3, '0')}`;
    const dup = await client.service.findUnique({
      where: { serviceCode: candidate },
      select: { id: true },
    });
    if (!dup) return candidate;
  }

  return `DV${Date.now().toString().slice(-6)}${randomInt(10, 100)}`;
}

// Sinh Mã Khoa duy nhất (`Department.departmentCode` - `@unique`): tăng dần `KH001`, `KH002`...
export async function generateUniqueDepartmentCode(
  client: DbClient = prisma,
  attempt = 0
): Promise<string> {
  const all = await client.department.findMany({ select: { departmentCode: true } });
  const maxSeq = extractMaxSequence(all.map((d) => d.departmentCode), /^KH(\d+)$/i, 1000000);
  const startNum = maxSeq + 1 + attempt;

  for (let i = 0; i < 15; i++) {
    const candidate = `KH${String(startNum + i).padStart(3, '0')}`;
    const dup = await client.department.findUnique({
      where: { departmentCode: candidate },
      select: { id: true },
    });
    if (!dup) return candidate;
  }

  return `KH${Date.now().toString().slice(-6)}${randomInt(10, 100)}`;
}
