export const NOTIFICATIONS_REFRESH_EVENT = 'notifications:refresh';
export const NOTIFICATIONS_OPEN_EVENT = 'notifications:open';

// Báo cho NotificationBell tải lại danh sách thông báo mới nhất
export function notifyNotificationsUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(NOTIFICATIONS_REFRESH_EVENT));
  }
}

// Mở bảng thông báo của NotificationBell từ thành phần khác (VD: nút "Xem tất cả")
export function openNotificationBell() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(NOTIFICATIONS_OPEN_EVENT));
  }
}
