import {
  parseBookingTime,
  parseScheduleTimes,
  RELEASED_APPOINTMENT_STATUSES,
} from '@/lib/booking-utils';

export type TimelineItemKind = 'shift' | 'break';
export type TimelineItemStatus = 'past' | 'active' | 'upcoming';
export type ShiftPeriod = 'morning' | 'afternoon' | 'evening';

export interface DoctorScheduleRow {
  id: number;
  date: string;
  timeSlots: string | null;
  clinic?: {
    id: number;
    name: string;
    roomNumber: string | null;
    facility?: {
      name: string;
    } | null;
  } | null;
}

export interface DoctorTodayAppointmentRow {
  id: number;
  bookingTime: string;
  status: string;
  room?: string | null;
}

export interface TodayWorkTimelineItem {
  id: string;
  kind: TimelineItemKind;
  period?: ShiftPeriod;
  time: string;
  startMinutes: number;
  endMinutes: number;
  title: string;
  room: string | null;
  patientCount: number;
  completedCount: number;
  slotCount: number;
  isUnscheduled?: boolean;
  status: TimelineItemStatus;
}

const DEFAULT_SLOT_DURATION_MINUTES = 30;
const MORNING_END_LIMIT = 12 * 60;
const AFTERNOON_END_LIMIT = 18 * 60;

const CANCELLED_STATUSES = new Set([
  ...RELEASED_APPOINTMENT_STATUSES,
  'Không đến',
  'KHÔNG ĐẾN',
  'Hủy',
  'HỦY',
]);

const COMPLETED_STATUSES = new Set(['HOÀN THÀNH', 'Hoàn thành', 'Đã khám', 'ĐÃ KHÁM']);

function formatMinutes(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, totalMinutes));
  const hours = Math.floor(clamped / 60);
  const minutes = clamped % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function parseSlotRange(value: string): { start: number; end: number } | null {
  const parsed = parseBookingTime(value);
  if (!parsed) return null;
  const hasExplicitEnd = value.includes('-');
  const end = hasExplicitEnd
    ? parsed.end
    : Math.min(23 * 60 + 59, parsed.start + DEFAULT_SLOT_DURATION_MINUTES);
  return { start: parsed.start, end };
}

function getPeriod(startMinutes: number): ShiftPeriod {
  if (startMinutes < MORNING_END_LIMIT) return 'morning';
  if (startMinutes < AFTERNOON_END_LIMIT) return 'afternoon';
  return 'evening';
}

function getPeriodTitle(period: ShiftPeriod): string {
  switch (period) {
    case 'morning':
      return 'Ca sáng • Khám bệnh';
    case 'afternoon':
      return 'Ca chiều • Khám bệnh';
    case 'evening':
      return 'Ca tối • Khám bệnh';
  }
}

function formatClinicRoom(clinic: DoctorScheduleRow['clinic']): string | null {
  if (!clinic) return null;
  const facilityPrefix = clinic.facility?.name ? `${clinic.facility.name} - ` : '';
  const roomSuffix = clinic.roomNumber ? ` (P. ${clinic.roomNumber})` : '';
  return `${facilityPrefix}${clinic.name}${roomSuffix}`;
}

export function getTimelineItemStatus(
  startMinutes: number,
  endMinutes: number,
  nowMinutes: number
): TimelineItemStatus {
  if (nowMinutes >= endMinutes) return 'past';
  if (nowMinutes >= startMinutes) return 'active';
  return 'upcoming';
}

export function buildDoctorTodayTimeline(
  schedules: DoctorScheduleRow[],
  appointments: DoctorTodayAppointmentRow[],
  nowMinutes: number
): TodayWorkTimelineItem[] {
  const activeAppointments = appointments
    .filter((apt) => !CANCELLED_STATUSES.has(apt.status))
    .map((apt) => {
      const range = parseSlotRange(apt.bookingTime);
      return {
        apt,
        range,
        period: range ? getPeriod(range.start) : null,
        isCompleted: COMPLETED_STATUSES.has(apt.status),
      };
    });

  const shiftItems: TodayWorkTimelineItem[] = [];
  const assignedAppointmentIds = new Set<number>();

  // 1. Gom các khung giờ từ bảng DoctorSchedule hôm nay theo từng ca (Sáng / Chiều / Tối)
  for (const schedule of schedules) {
    const rawSlots = parseScheduleTimes(schedule.timeSlots);
    const parsedSlots = rawSlots
      .map((slot) => parseSlotRange(slot))
      .filter((slot): slot is { start: number; end: number } => slot !== null)
      .sort((a, b) => a.start - b.start);

    if (!parsedSlots.length) continue;

    const groupedByPeriod = new Map<ShiftPeriod, Array<{ start: number; end: number }>>();
    for (const slot of parsedSlots) {
      const period = getPeriod(slot.start);
      const bucket = groupedByPeriod.get(period) || [];
      bucket.push(slot);
      groupedByPeriod.set(period, bucket);
    }

    const roomLabel = formatClinicRoom(schedule.clinic);

    for (const period of ['morning', 'afternoon', 'evening'] as const) {
      const slots = groupedByPeriod.get(period);
      if (!slots || !slots.length) continue;

      const startMinutes = slots[0].start;
      const endMinutes = Math.max(...slots.map((s) => s.end));

      shiftItems.push({
        id: `schedule-${schedule.id}-${period}`,
        kind: 'shift',
        period,
        time: `${formatMinutes(startMinutes)} - ${formatMinutes(endMinutes)}`,
        startMinutes,
        endMinutes,
        title: getPeriodTitle(period),
        room: roomLabel,
        patientCount: 0,
        completedCount: 0,
        slotCount: slots.length,
        status: getTimelineItemStatus(startMinutes, endMinutes, nowMinutes),
      });
    }
  }

  shiftItems.sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes);

  // 2. Gán các lịch hẹn đang hoạt động hôm nay vào đúng ca khám tương ứng
  for (const entry of activeAppointments) {
    if (!entry.range || !entry.period) continue;
    const matchedShift =
      shiftItems.find(
        (shift) =>
          entry.range!.start >= shift.startMinutes && entry.range!.start < shift.endMinutes
      ) || shiftItems.find((shift) => shift.period === entry.period);

    if (matchedShift) {
      matchedShift.patientCount += 1;
      if (entry.isCompleted) matchedShift.completedCount += 1;
      assignedAppointmentIds.add(entry.apt.id);
    }
  }

  // 3. Nếu có lịch hẹn hôm nay nhưng chưa có ca trực tương ứng trong DoctorSchedule, vẫn tạo ca hiển thị để không bị thiếu dữ liệu
  const unassigned = activeAppointments.filter(
    (entry) => entry.range && entry.period && !assignedAppointmentIds.has(entry.apt.id)
  );
  if (unassigned.length > 0) {
    const byPeriod = new Map<ShiftPeriod, typeof unassigned>();
    for (const entry of unassigned) {
      const bucket = byPeriod.get(entry.period!) || [];
      bucket.push(entry);
      byPeriod.set(entry.period!, bucket);
    }

    for (const period of ['morning', 'afternoon', 'evening'] as const) {
      const entries = byPeriod.get(period);
      if (!entries || !entries.length) continue;

      const startMinutes = Math.min(...entries.map((e) => e.range!.start));
      const endMinutes = Math.max(...entries.map((e) => e.range!.end));
      const firstRoom = entries.find((e) => e.apt.room && e.apt.room !== 'Chưa xếp phòng')?.apt.room || null;

      shiftItems.push({
        id: `unscheduled-${period}`,
        kind: 'shift',
        period,
        time: `${formatMinutes(startMinutes)} - ${formatMinutes(endMinutes)}`,
        startMinutes,
        endMinutes,
        title: getPeriodTitle(period),
        room: firstRoom,
        patientCount: entries.length,
        completedCount: entries.filter((e) => e.isCompleted).length,
        slotCount: entries.length,
        isUnscheduled: true,
        status: getTimelineItemStatus(startMinutes, endMinutes, nowMinutes),
      });
    }

    shiftItems.sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes);
  }

  // 4. Chèn khoảng nghỉ trưa nếu bác sĩ trực cả ca sáng lẫn ca chiều và có khoảng nghỉ giữa 2 ca
  const timeline: TodayWorkTimelineItem[] = [];
  for (let i = 0; i < shiftItems.length; i++) {
    const current = shiftItems[i];
    timeline.push(current);

    const next = shiftItems[i + 1];
    if (
      next &&
      current.period === 'morning' &&
      next.period === 'afternoon' &&
      next.startMinutes - current.endMinutes >= 30
    ) {
      timeline.push({
        id: `break-${current.endMinutes}-${next.startMinutes}`,
        kind: 'break',
        time: `${formatMinutes(current.endMinutes)} - ${formatMinutes(next.startMinutes)}`,
        startMinutes: current.endMinutes,
        endMinutes: next.startMinutes,
        title: 'Nghỉ trưa',
        room: null,
        patientCount: 0,
        completedCount: 0,
        slotCount: 0,
        status: getTimelineItemStatus(current.endMinutes, next.startMinutes, nowMinutes),
      });
    }
  }

  return timeline;
}
