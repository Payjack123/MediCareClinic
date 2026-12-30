'use server';

import { getBookableSchedules } from '@/lib/booking';

export async function getLandingAvailability(facilityId: number) {
  if (!Number.isSafeInteger(facilityId) || facilityId <= 0) {
    return { success: false, schedules: [], message: 'Vui lòng chọn cơ sở khám.' };
  }
  try {
    return { success: true, schedules: await getBookableSchedules(facilityId) };
  } catch (error) {
    console.error('Không thể tải lịch trực:', error);
    return { success: false, schedules: [], message: 'Không thể tải lịch khám. Vui lòng thử lại.' };
  }
}
