// Keep storage compatible with the existing reception/doctor screens. Accept
// both formats when reading appointments created by the old landing page.
export function normalizeBookingDate(value: string): string | null {
  if (typeof value !== 'string') return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const local = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!iso && !local) return null;
  const [year, month, day] = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : [Number(local![3]), Number(local![2]), Number(local![1])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function bookingDateAliases(value: string): string[] {
  const iso = normalizeBookingDate(value);
  return iso ? [iso, iso.split('-').reverse().join('/')] : [];
}

export function storedBookingDate(value: string): string {
  const dates = bookingDateAliases(value);
  if (!dates.length) throw new Error('Ngày khám không hợp lệ');
  return dates[1];
}

// Bước 1a: Đổi khung giờ khám (VD: "08:30" hoặc "08:30 - 09:00") sang tổng số phút tính từ 00:00
export function parseBookingTime(value: string) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{2}):(\d{2})(?:\s*-\s*(\d{2}):(\d{2}))?$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  // Quy giờ bắt đầu ra phút (VD: 08:30 -> 8 * 60 + 30 = 510 phút)
  const start = hour * 60 + minute;
  let end = start + 1;
  if (match[3]) {
    const endHour = Number(match[3]);
    const endMinute = Number(match[4]);
    if (endHour > 23 || endMinute > 59) return null;
    end = endHour * 60 + endMinute;
    if (end <= start) return null;
  }
  return { start, end };
}

export function bookingTimesOverlap(left: string, right: string): boolean {
  const a = parseBookingTime(left);
  const b = parseBookingTime(right);
  return !!a && !!b && a.start < b.end && b.start < a.end;
}

// Bước 1b: Lấy ngày (YYYY-MM-DD) và giờ hiện tại (tính bằng tổng số phút) theo múi giờ Việt Nam (UTC+7)
export function vietnamDateTime(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const part = (name: string) => parts.find(p => p.type === name)!.value;
  return { date: `${part('year')}-${part('month')}-${part('day')}`, minutes: Number(part('hour')) * 60 + Number(part('minute')) };
}

// Bước 1c: Kiểm tra khung giờ còn ở tương lai hay đã trôi qua (true = HIỆN, false = ẨN)
export function isFutureBooking(date: string, time: string, now = new Date()): boolean {
  const iso = normalizeBookingDate(date); // Chuẩn hóa ngày khám về YYYY-MM-DD
  const slot = parseBookingTime(time);    // Đổi giờ khám ra số phút (slot.start)
  const current = vietnamDateTime(now);   // Ngày & phút hiện tại theo giờ Việt Nam
  // Hiện nếu: ngày khám > hôm nay (ngày mai trở đi) HOẶC đúng hôm nay và phút bắt đầu > phút hiện tại
  // (VD: lúc 08:30 = 510 phút -> ca 08:30 có 510 > 510 là Sai nên bị ẨN, ca 09:00 có 540 > 510 là Đúng nên HIỆN)
  return !!iso && !!slot && (iso > current.date || (iso === current.date && slot.start > current.minutes));
}

export function parseScheduleTimes(value: string | null): string[] {
  try {
    const parsed: unknown = JSON.parse(value || '[]');
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((time): time is string => typeof time === 'string' && !!parseBookingTime(time)))].sort()
      : [];
  } catch {
    return [];
  }
}

export const RELEASED_APPOINTMENT_STATUSES = ['ĐÃ HỦY', 'Đã hủy', 'BỎ LƯỢT', 'QUÁ HẠN', 'Quá hạn', 'Không đến', 'KHÔNG ĐẾN'];

export function generateRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export interface BookingPatient {
  id: number;
  fullName: string;
  phone: string | null;
  dob: string | null;
  gender: string | null;
}

export interface BookableSchedule {
  id: number;
  doctorId: number;
  doctorName: string;
  doctorPrice: number;
  specialtyId: number | null;
  specialty: string;
  clinicId: number;
  clinicName: string;
  facilityId: number;
  facilityName: string;
  room: string;
  date: string;
  times: string[];
  availableTimes: string[];
  appointmentCount: number;
}
