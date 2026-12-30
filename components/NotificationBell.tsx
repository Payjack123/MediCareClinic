'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import {
  Bell,
  Check,
  CheckCheck,
  Info,
  AlertTriangle,
  AlertCircle,
  CalendarCheck,
  CalendarClock,
  CreditCard,
  ShieldPlus,
  TestTube,
  Pill,
  X,
} from 'lucide-react';
import {
  getMyNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
} from '@/app/actions/notifications';
import {
  NOTIFICATIONS_REFRESH_EVENT,
  NOTIFICATIONS_OPEN_EVENT,
  notifyNotificationsUpdated,
} from '@/lib/notifications-client';

interface NotificationItem {
  id: number;
  title: string;
  message: string;
  isRead: boolean;
  type: string;
  link?: string | null;
  createdAt: string | Date;
}

export default function NotificationBell() {
  const router = useRouter();
  const pathname = usePathname();
  const notificationsPageHref = pathname?.startsWith('/patient')
    ? '/patient/notifications'
    : pathname?.startsWith('/doctor')
      ? '/doctor/notifications'
      : pathname?.startsWith('/receptionist')
        ? '/receptionist/notifications'
        : null;
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isMarkingAll, setIsMarkingAll] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  // Tải danh sách thông báo từ server
  const fetchNotifications = useCallback(async (showSpinner = false) => {
    if (showSpinner) setIsLoading(true);
    try {
      const res = await getMyNotifications();
      if (res.success) {
        setNotifications(res.data as NotificationItem[]);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Khởi tạo dữ liệu và lắng nghe sự kiện click ngoài, làm mới, mở bảng thông báo
  useEffect(() => {
    fetchNotifications(true);

    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleRefresh = () => fetchNotifications(false);

    const handleOpen = () => {
      setIsOpen(true);
      fetchNotifications(false);
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener(NOTIFICATIONS_REFRESH_EVENT, handleRefresh);
    window.addEventListener(NOTIFICATIONS_OPEN_EVENT, handleOpen);
    window.addEventListener('focus', handleRefresh);

    const pollInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchNotifications(false);
      }
    }, 10000);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener(NOTIFICATIONS_REFRESH_EVENT, handleRefresh);
      window.removeEventListener(NOTIFICATIONS_OPEN_EVENT, handleOpen);
      window.removeEventListener('focus', handleRefresh);
      window.clearInterval(pollInterval);
    };
  }, [fetchNotifications]);

  // Đóng/mở dropdown và tự cập nhật lại thông báo khi mở
  const handleToggle = () => {
    const nextOpen = !isOpen;
    setIsOpen(nextOpen);
    if (nextOpen) {
      fetchNotifications(false);
    }
  };

  // Đánh dấu đã đọc và điều hướng nếu thông báo có link
  const handleNotificationClick = async (notif: NotificationItem) => {
    if (!notif.isRead) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === notif.id ? { ...n, isRead: true } : n))
      );
      await markNotificationAsRead(notif.id);
      notifyNotificationsUpdated();
    }
    if (notif.link) {
      setIsOpen(false);
      router.push(notif.link);
    }
  };

  // Đánh dấu đã đọc toàn bộ thông báo chưa đọc
  const handleMarkAllAsRead = async () => {
    if (unreadCount === 0 || isMarkingAll) return;
    setIsMarkingAll(true);
    const res = await markAllNotificationsAsRead();
    if (res.success) {
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      notifyNotificationsUpdated();
    }
    setIsMarkingAll(false);
  };

  // Chọn icon theo loại thông báo
  const getIcon = (type: string) => {
    switch (type) {
      case 'APPOINTMENT':
        return <CalendarCheck size={18} className="text-blue-600" />;
      case 'FOLLOW_UP':
        return <CalendarClock size={18} className="text-orange-500" />;
      case 'LAB':
      case 'TEST':
        return <TestTube size={18} className="text-teal-600" />;
      case 'PRESCRIPTION':
        return <Pill size={18} className="text-purple-600" />;
      case 'PAYMENT':
        return <CreditCard size={18} className="text-emerald-600" />;
      case 'INSURANCE':
        return <ShieldPlus size={18} className="text-sky-600" />;
      case 'WARNING':
        return <AlertTriangle size={18} className="text-orange-500" />;
      case 'DANGER':
        return <AlertCircle size={18} className="text-red-500" />;
      case 'SUCCESS':
        return <Check size={18} className="text-green-600" />;
      default:
        return <Info size={18} className="text-blue-500" />;
    }
  };

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Nút chuông thông báo */}
      <button
        type="button"
        aria-label="Thông báo"
        onClick={handleToggle}
        className="relative p-2.5 bg-gray-50 border border-gray-200 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-600 rounded-full text-gray-600 transition-all focus:outline-none focus:ring-2 focus:ring-blue-100"
      >
        <Bell size={20} />
        {unreadCount > 0 && (
          <span className="absolute top-0 right-0 -mt-1 -mr-1 flex items-center justify-center min-w-5 h-5 px-1 bg-red-500 text-white text-[10px] font-black rounded-full border-2 border-white shadow-sm">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Bảng danh sách thông báo */}
      {isOpen && (
        <div className="absolute right-0 mt-3 w-80 sm:w-96 max-w-[calc(100vw-2rem)] bg-white rounded-2xl shadow-2xl border border-gray-100 z-50 overflow-hidden origin-top-right animate-in fade-in zoom-in duration-200">
          <div className="bg-gray-50 border-b border-gray-100 px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-gray-800">Thông báo</h3>
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 text-[11px] font-bold bg-blue-100 text-blue-700 rounded-full">
                  {unreadCount} mới
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Đóng thông báo"
              className="text-gray-400 hover:text-gray-600 p-1"
            >
              <X size={16} />
            </button>
          </div>

          <div className="max-h-[400px] overflow-y-auto">
            {isLoading ? (
              <div className="p-8 text-center text-gray-400 text-sm">Đang tải...</div>
            ) : notifications.length === 0 ? (
              <div className="p-8 text-center text-gray-500 text-sm flex flex-col items-center gap-2">
                <Bell size={32} className="text-gray-200" />
                <p>Bạn không có thông báo nào mới.</p>
              </div>
            ) : (
              <div className="divide-y divide-gray-50">
                {notifications.map((notif) => (
                  <div
                    key={notif.id}
                    className={`p-4 hover:bg-gray-50 transition flex gap-3 cursor-pointer ${
                      notif.isRead ? 'opacity-75' : 'bg-blue-50/40'
                    }`}
                    onClick={() => handleNotificationClick(notif)}
                  >
                    <div className="mt-0.5 flex-shrink-0">{getIcon(notif.type)}</div>
                    <div className="flex-1 min-w-0">
                      <p
                        className={`text-sm ${
                          notif.isRead ? 'text-gray-600 font-medium' : 'text-gray-900 font-bold'
                        }`}
                      >
                        {notif.title}
                      </p>
                      <p className="text-xs text-gray-500 mt-1 leading-relaxed break-words">
                        {notif.message}
                      </p>
                      <p className="text-[10px] text-gray-400 mt-2">
                        {new Date(notif.createdAt).toLocaleString('vi-VN')}
                      </p>
                    </div>
                    {!notif.isRead && (
                      <div className="w-2 h-2 bg-blue-600 rounded-full mt-1.5 flex-shrink-0" />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-gray-100 p-2.5 bg-gray-50 flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={handleMarkAllAsRead}
              disabled={unreadCount === 0 || isMarkingAll}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2563EB] hover:text-blue-800 disabled:text-gray-400 disabled:cursor-not-allowed transition-colors"
            >
              <CheckCheck size={14} />
              {isMarkingAll ? 'Đang xử lý...' : 'Đánh dấu đã đọc tất cả'}
            </button>
            {notificationsPageHref && (
              <>
                <span className="text-gray-300">|</span>
                <Link
                  href={notificationsPageHref}
                  onClick={() => setIsOpen(false)}
                  className="text-xs font-bold text-gray-600 hover:text-[#2563EB] transition-colors"
                >
                  Xem tất cả
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
