export const EXAMINING_STATUS = 'ĐANG KHÁM';

export const EXAMINING_STATUSES = ['ĐANG KHÁM', 'Đang khám'] as const;

export const COMPLETED_STATUSES = ['HOÀN THÀNH', 'Đã khám'] as const;

export const CALLABLE_QUEUE_STATUSES = ['ĐÃ CẤP SỐ', 'BỎ LƯỢT'] as const;

export const EXAM_STARTED_NOTIFICATION_TITLE = 'Gọi bệnh nhân vào phòng khám';

export const RECEPTIONIST_CANNOT_COMPLETE_MESSAGE =
  'Lễ tân không thể tự kết thúc khám. Lượt khám chỉ hoàn thành khi bác sĩ phụ trách xác nhận kết thúc khám.';

export function isExaminingStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return EXAMINING_STATUSES.includes(status as (typeof EXAMINING_STATUSES)[number]);
}

export function isCompletedStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return COMPLETED_STATUSES.includes(status as (typeof COMPLETED_STATUSES)[number]);
}

/**
 * Tạo nội dung thông báo gửi bác sĩ đồng thời lưu mốc bắt đầu khám của lịch hẹn.
 */
export function buildExamStartedNotificationMessage(params: {
  patientName: string;
  queueNumber?: string | null;
  appointmentCode?: string | null;
  appointmentId: number;
  room?: string | null;
}): string {
  const queueSuffix = params.queueNumber ? ` (số ${params.queueNumber})` : '';
  const codeMarker = params.appointmentCode || `#${params.appointmentId}`;
  const roomLabel = (params.room || 'phòng khám').trim();
  return `Lễ tân đã gọi bệnh nhân ${params.patientName}${queueSuffix} — mã lịch ${codeMarker} vào ${roomLabel}. Vui lòng tiếp nhận và xác nhận kết thúc sau khi khám xong.`;
}

/**
 * Kiểm tra thông báo có gắn với đúng lịch hẹn (tránh khớp nhầm #1 với #10).
 */
export function matchesAppointmentMarker(
  message: string,
  appointmentCode: string | null | undefined,
  appointmentId: number
): boolean {
  if (appointmentCode && message.includes(appointmentCode)) {
    return true;
  }
  const idPattern = new RegExp(`#${appointmentId}(?:\\D|$)`);
  return idPattern.test(message);
}

/**
 * Định dạng thời gian đang khám dạng MM:SS (hoặc HH:MM:SS nếu từ 1 giờ trở lên).
 */
export function formatExamDuration(
  startedAtMs: number | null | undefined,
  nowMs: number
): string {
  if (startedAtMs == null || !Number.isFinite(startedAtMs) || !Number.isFinite(nowMs)) {
    return '00:00';
  }
  const totalSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

const PLACEHOLDER_ROOMS = new Set([
  '',
  'chưa xếp phòng',
  'chưa phân bổ',
  'chưa sắp phòng',
  'chưa xếp',
  'chưa xác định',
  'phòng khám',
]);

export interface QueueSlotRef {
  id: number;
  doctorId: number;
  patientId?: number | null;
  room?: string | null;
  doctorName?: string | null;
  queueNumber?: string | null;
  patientName?: string | null;
}

export interface ActiveExaminationInfo {
  id: number;
  doctorId: number;
  patientId?: number | null;
  room?: string | null;
  doctorName?: string | null;
  queueNumber?: string | null;
  patientName: string;
}

/**
 * Chuẩn hóa tên phòng khám để so sánh trùng phòng.
 * Trả về null nếu phòng chưa được phân bổ hoặc chỉ là nhãn mặc định chung.
 */
export function normalizeRoomKey(room: string | null | undefined): string | null {
  if (!room) return null;
  const normalized = room.trim().replace(/\s+/g, ' ').toLowerCase();
  if (PLACEHOLDER_ROOMS.has(normalized)) return null;
  return normalized;
}

/**
 * Chuẩn hóa tên bác sĩ có tiền tố "BS. ".
 */
export function formatDoctorLabel(doctorName: string | null | undefined): string {
  const cleaned = (doctorName || '').trim();
  if (!cleaned) return 'Bác sĩ';
  return /^BS\.?\s/i.test(cleaned) ? cleaned : `BS. ${cleaned}`;
}

/**
 * Trích xuất tên bệnh nhân hiển thị (xử lý trường hợp đặt khám hộ người thân).
 */
export function extractDisplayPatientName(
  patientFullName: string | null | undefined,
  reason: string | null | undefined
): string {
  let displayName = (patientFullName || 'Bệnh nhân').trim();
  if (reason && reason.startsWith('Người khám:')) {
    const nameMatch = reason.match(/Người khám: (.*?) - Mã BN:/);
    if (nameMatch && nameMatch[1]?.trim()) {
      displayName = nameMatch[1].trim();
    }
  }
  return displayName;
}

/**
 * Quy đổi số thứ tự (VD: "A001" -> 1, "A010" -> 10) để sắp xếp đúng thứ tự số học.
 */
export function parseQueueNumberValue(queueNumber: string | null | undefined): number {
  if (!queueNumber) return Number.MAX_SAFE_INTEGER;
  const digits = queueNumber.replace(/\D/g, '');
  if (!digits) return Number.MAX_SAFE_INTEGER;
  const parsed = parseInt(digits, 10);
  return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
}

/**
 * Sắp xếp danh sách hàng đợi theo số thứ tự tăng dần (ưu tiên giá trị số, sau đó chuỗi, sau đó id).
 */
export function sortQueueItems<T extends { queueNumber?: string | null; id?: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const numDiff = parseQueueNumberValue(a.queueNumber) - parseQueueNumberValue(b.queueNumber);
    if (numDiff !== 0) return numDiff;
    const strA = a.queueNumber || '';
    const strB = b.queueNumber || '';
    if (strA !== strB) return strA.localeCompare(strB);
    return (a.id ?? 0) - (b.id ?? 0);
  });
}

/**
 * Kiểm tra phòng của lịch hẹn có khớp bộ lọc phòng khám trên giao diện hay không.
 * Hỗ trợ khớp chính xác hoặc khớp theo số phòng (VD: "Phòng 201" khớp "... (P. 201)").
 */
export function matchesRoomFilter(
  appointmentRoom: string | null | undefined,
  filterRoom: string | null | undefined
): boolean {
  if (!filterRoom || filterRoom === 'all') return true;
  if (!appointmentRoom) return false;

  const normalizedApt = appointmentRoom.trim().replace(/\s+/g, ' ').toLowerCase();
  const normalizedFilter = filterRoom.trim().replace(/\s+/g, ' ').toLowerCase();
  if (normalizedApt === normalizedFilter) return true;

  const roomToken = normalizedFilter.replace(/^(phòng|p\.?)\s*/i, '').trim();
  if (!roomToken) return false;

  return (
    normalizedApt.includes(`(p. ${roomToken})`) ||
    normalizedApt.includes(`(p.${roomToken})`) ||
    normalizedApt.includes(`phòng ${roomToken}`) ||
    normalizedApt === `p. ${roomToken}`
  );
}

/**
 * Tìm lượt khám đang ở trạng thái ĐANG KHÁM gây xung đột với lịch hẹn cần gọi:
 * - Cùng bác sĩ (doctorId), HOẶC
 * - Cùng phòng khám vật lý (normalizeRoomKey khác null và trùng nhau), HOẶC
 * - Cùng bệnh nhân (patientId khác null và trùng nhau — 1 bệnh nhân không thể đồng thời khám ở 2 phòng).
 *
 * Ưu tiên trả về lượt khám trùng cả bác sĩ & phòng, sau đó trùng bác sĩ, trùng phòng, rồi trùng bệnh nhân.
 */
export function findBlockingExamination(
  target: QueueSlotRef,
  activeExams: ActiveExaminationInfo[]
): ActiveExaminationInfo | null {
  const targetRoomKey = normalizeRoomKey(target.room);

  let sameDoctorMatch: ActiveExaminationInfo | null = null;
  let sameRoomMatch: ActiveExaminationInfo | null = null;
  let samePatientMatch: ActiveExaminationInfo | null = null;

  for (const active of activeExams) {
    if (active.id === target.id) continue;

    const isSameDoctor = active.doctorId === target.doctorId;
    const activeRoomKey = normalizeRoomKey(active.room);
    const isSameRoom = Boolean(targetRoomKey && activeRoomKey && targetRoomKey === activeRoomKey);
    const isSamePatient = Boolean(
      target.patientId && active.patientId && target.patientId === active.patientId
    );

    if (isSameDoctor && isSameRoom) {
      return active;
    }
    if (isSameDoctor && !sameDoctorMatch) {
      sameDoctorMatch = active;
    }
    if (isSameRoom && !sameRoomMatch) {
      sameRoomMatch = active;
    }
    if (isSamePatient && !samePatientMatch) {
      samePatientMatch = active;
    }
  }

  return sameDoctorMatch ?? sameRoomMatch ?? samePatientMatch ?? null;
}

/**
 * Tạo thông báo tiếng Việt rõ ràng khi không thể gọi bệnh nhân do phòng, bác sĩ hoặc chính bệnh nhân đang trong lượt khám khác.
 */
export function formatBlockingExaminationMessage(
  target: QueueSlotRef,
  blocking: ActiveExaminationInfo
): string {
  const targetRoomKey = normalizeRoomKey(target.room);
  const blockingRoomKey = normalizeRoomKey(blocking.room);
  const isSameDoctor = blocking.doctorId === target.doctorId;
  const isSameRoom = Boolean(targetRoomKey && blockingRoomKey && targetRoomKey === blockingRoomKey);
  const isSamePatient = Boolean(
    target.patientId && blocking.patientId && target.patientId === blocking.patientId
  );

  const doctorLabel = formatDoctorLabel(blocking.doctorName || target.doctorName);
  const roomLabel = (blocking.room || target.room || '').trim();
  const queueSuffix = blocking.queueNumber ? ` (số ${blocking.queueNumber})` : '';

  if (isSameDoctor && isSameRoom && roomLabel) {
    return `${doctorLabel} tại ${roomLabel} đang khám cho bệnh nhân ${blocking.patientName}${queueSuffix}. Vui lòng kết thúc lượt khám hiện tại trước khi gọi bệnh nhân tiếp theo.`;
  }

  if (isSameDoctor) {
    return `${doctorLabel} đang khám cho bệnh nhân ${blocking.patientName}${queueSuffix}. Vui lòng kết thúc lượt khám hiện tại trước khi gọi bệnh nhân tiếp theo.`;
  }

  if (isSameRoom && roomLabel) {
    return `${roomLabel} đang có bệnh nhân ${blocking.patientName}${queueSuffix} đang khám. Vui lòng chờ lượt khám hiện tại kết thúc trước khi gọi bệnh nhân tiếp theo.`;
  }

  if (isSamePatient) {
    const locationText = roomLabel ? ` tại ${roomLabel}` : '';
    return `Bệnh nhân ${blocking.patientName}${queueSuffix} hiện đang khám với ${doctorLabel}${locationText}. Vui lòng chờ lượt khám hiện tại kết thúc trước khi gọi sang phòng khác.`;
  }

  return `Phòng khám hoặc bác sĩ hiện đang khám cho bệnh nhân ${blocking.patientName}${queueSuffix}. Vui lòng kết thúc lượt khám hiện tại trước khi gọi bệnh nhân tiếp theo.`;
}

/**
 * Chọn bệnh nhân chờ đầu tiên có thể gọi vào khám (bác sĩ và phòng khám đều đang trống).
 * Nếu tất cả bệnh nhân đang chờ đều thuộc phòng/bác sĩ đang bận khám, trả về candidate = null
 * kèm theo thông tin lượt khám đang chặn bệnh nhân đầu tiên để hiển thị thông báo cụ thể.
 */
export function selectNextCallableAppointment<T extends QueueSlotRef>(
  waitingAppointments: T[],
  activeExams: ActiveExaminationInfo[]
): {
  candidate: T | null;
  firstWaiting: T | null;
  firstBlocking: ActiveExaminationInfo | null;
} {
  const sortedWaiting = sortQueueItems(waitingAppointments);
  if (sortedWaiting.length === 0) {
    return { candidate: null, firstWaiting: null, firstBlocking: null };
  }

  let firstBlocking: ActiveExaminationInfo | null = null;
  for (let i = 0; i < sortedWaiting.length; i++) {
    const waiting = sortedWaiting[i];
    const blocking = findBlockingExamination(waiting, activeExams);
    if (!blocking) {
      return { candidate: waiting, firstWaiting: sortedWaiting[0], firstBlocking: null };
    }
    if (i === 0) {
      firstBlocking = blocking;
    }
  }

  return {
    candidate: null,
    firstWaiting: sortedWaiting[0],
    firstBlocking,
  };
}
