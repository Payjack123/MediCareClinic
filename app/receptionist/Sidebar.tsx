'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Home,
  UserCheck,
  Ticket,
  Users,
  CalendarDays,
  CalendarClock,
  CalendarRange,
  Search,
  MessageSquare,
  Bell,
  LogOut,
  HeartPulse,
  CreditCard,
  FileText,
  ShieldPlus,
  BarChart3,
  Settings
} from 'lucide-react';
import NotificationBell from '@/components/NotificationBell';
import ReceptionistAccount, { useCurrentReceptionist } from '@/components/ReceptionistAccount';
import { normalizeReceptionistName } from '@/components/ReceptionistAvatar';
import { performLogout } from '@/lib/auth-client';
import { getMyUnreadNotificationCount } from '@/app/actions/notifications';
import { NOTIFICATIONS_REFRESH_EVENT } from '@/lib/notifications-client';

function Subtitle({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mt-4 mb-2 px-4">{children}</p>
  );
}

export default function ReceptionistLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const segments = pathname.split('/').filter(Boolean);
  const activePage = segments[1] || 'dashboard';
  const currentReceptionist = useCurrentReceptionist();
  const displayName = normalizeReceptionistName(currentReceptionist?.fullName) || 'Lễ tân';
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  useEffect(() => {
    let active = true;

    const loadUnread = async () => {
      try {
        const res = await fetch('/api/support-chat/receptionist?summary=1', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (active && data.success && typeof data.totalUnread === 'number') {
          setUnreadMessages(data.totalUnread);
        }
      } catch {
        // Ignore transient polling errors
      }
    };

    loadUnread();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadUnread();
      }
    }, 5000);

    const handleUpdated = (event: Event) => {
      const customEvent = event as CustomEvent<{ totalUnread?: number }>;
      if (typeof customEvent.detail?.totalUnread === 'number') {
        setUnreadMessages(customEvent.detail.totalUnread);
      } else {
        loadUnread();
      }
    };

    window.addEventListener('medicare:support-chat-updated', handleUpdated);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('medicare:support-chat-updated', handleUpdated);
    };
  }, []);

  useEffect(() => {
    let active = true;

    const loadUnreadNotifications = async () => {
      try {
        const res = await getMyUnreadNotificationCount();
        if (active && res.success) {
          setUnreadNotifications(res.count);
        }
      } catch {
        // Ignore transient polling errors
      }
    };

    loadUnreadNotifications();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadUnreadNotifications();
      }
    }, 15000);

    const handleRefresh = () => {
      loadUnreadNotifications();
    };

    window.addEventListener(NOTIFICATIONS_REFRESH_EVENT, handleRefresh);
    window.addEventListener('focus', handleRefresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener(NOTIFICATIONS_REFRESH_EVENT, handleRefresh);
      window.removeEventListener('focus', handleRefresh);
    };
  }, []);

  const getLinkClass = (pageName: string) => {
    return activePage === pageName
      ? "flex items-center gap-3 px-4 py-2.5 bg-[#2563EB] text-white rounded-xl font-semibold shadow-md shadow-blue-200 transition-all duration-200 text-sm"
      : "flex items-center gap-3 px-4 py-2.5 hover:bg-blue-50/70 text-slate-600 hover:text-[#2563EB] rounded-xl font-medium transition-all duration-200 text-sm";
  };

  const getIconClass = (pageName: string) => {
    return activePage === pageName ? "text-white" : "text-slate-400";
  };

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-slate-800 font-sans">
      {/* Sidebar */}
      <aside className="w-64 bg-white border-r border-slate-200/80 flex flex-col h-screen sticky top-0 shrink-0 z-20 shadow-sm">
        <div className="h-20 flex items-center px-6 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-blue-50 flex items-center justify-center text-[#2563EB]">
              <HeartPulse size={26} strokeWidth={2.5} />
            </div>
            <div className="flex flex-col">
              <span className="font-extrabold text-xl text-blue-700 tracking-tight leading-tight">MediCare</span>
              <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">Hệ thống phòng khám</span>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto py-4 flex flex-col gap-1 px-3 custom-scrollbar">
          <Link href="/receptionist/dashboard" className={getLinkClass('dashboard')}>
            <Home size={20} className={getIconClass('dashboard')} /> Tổng quan
          </Link>
          <Link href="/receptionist/messages" className={getLinkClass('messages')}>
            <MessageSquare size={20} className={getIconClass('messages')} />
            <span className="flex-1">Tin nhắn hỗ trợ</span>
            {unreadMessages > 0 && (
              <span
                className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full ${
                  activePage === 'messages'
                    ? 'bg-white text-[#2563EB]'
                    : 'bg-red-500 text-white'
                }`}
              >
                {unreadMessages > 99 ? '99+' : unreadMessages}
              </span>
            )}
          </Link>
          <Link href="/receptionist/notifications" className={getLinkClass('notifications')}>
            <Bell size={20} className={getIconClass('notifications')} />
            <span className="flex-1">Thông báo</span>
            {unreadNotifications > 0 && (
              <span
                className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full ${
                  activePage === 'notifications'
                    ? 'bg-white text-[#2563EB]'
                    : 'bg-red-500 text-white'
                }`}
              >
                {unreadNotifications > 99 ? '99+' : unreadNotifications}
              </span>
            )}
          </Link>

          <Subtitle>TIẾP ĐÓN</Subtitle>
          <Link href="/receptionist/check-in" className={getLinkClass('check-in')}>
            <UserCheck size={20} className={getIconClass('check-in')} /> Check-in bệnh nhân
          </Link>
          <Link href="/receptionist/tickets" className={getLinkClass('tickets')}>
            <Ticket size={20} className={getIconClass('tickets')} /> Cấp số thứ tự
          </Link>
          <Link href="/receptionist/queue" className={getLinkClass('queue')}>
            <Users size={20} className={getIconClass('queue')} /> Hàng đợi khám
          </Link>

          <Subtitle>LỊCH HẸN</Subtitle>
          <Link href="/receptionist/appointments" className={getLinkClass('appointments')}>
            <CalendarDays size={20} className={getIconClass('appointments')} /> Danh sách lịch hẹn
          </Link>
          <Link href="/receptionist/today-appointments" className={getLinkClass('today-appointments')}>
            <CalendarClock size={20} className={getIconClass('today-appointments')} /> Lịch hẹn hôm nay
          </Link>
          <Link href="/receptionist/tomorrow-appointments" className={getLinkClass('tomorrow-appointments')}>
            <CalendarRange size={20} className={getIconClass('tomorrow-appointments')} /> Lịch hẹn ngày mai
          </Link>

          <Subtitle>BỆNH NHÂN</Subtitle>
          <Link href="/receptionist/patients" className={getLinkClass('patients')}>
            <Users size={20} className={getIconClass('patients')} /> Danh sách bệnh nhân
          </Link>

          <Subtitle>THANH TOÁN</Subtitle>
          <Link href="/receptionist/insurance" className={getLinkClass('insurance')}>
            <ShieldPlus size={20} className={getIconClass('insurance')} /> BHYT
          </Link>
          <Link href="/receptionist/invoices" className={getLinkClass('invoices')}>
            <FileText size={20} className={getIconClass('invoices')} /> Hóa đơn
          </Link>
          <Link href="/receptionist/fee" className={getLinkClass('fee')}>
            <CreditCard size={20} className={getIconClass('fee')} /> Thu phí
          </Link>

          <Subtitle>BÁO CÁO</Subtitle>
          <Link href="/receptionist/reports" className={getLinkClass('reports')}>
            <BarChart3 size={20} className={getIconClass('reports')} /> Báo cáo trong ngày
          </Link>

          <Subtitle>CÀI ĐẶT</Subtitle>
          <Link href="/receptionist/settings" className={getLinkClass('settings')}>
            <Settings size={20} className={getIconClass('settings')} /> Cài đặt cá nhân
          </Link>
        </div>

        <div className="p-4 border-t border-gray-100">
          <button
            type="button"
            onClick={() => performLogout('/login')}
            className="w-full flex items-center gap-3 px-4 py-2.5 text-red-600 hover:bg-red-50 hover:text-red-700 rounded-xl font-medium transition-colors cursor-pointer"
          >
            <LogOut size={20} />
            Đăng xuất
          </button>
        </div>
      </aside>

      {/* Main Content including Header */}
      <main className="flex-1 flex flex-col h-screen overflow-hidden relative bg-[#F8FAFC]">
        <header className="h-20 bg-white border-b border-slate-200/80 flex items-center justify-between px-8 sticky top-0 z-10 shrink-0">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Xin chào, {displayName === 'Lễ tân' ? 'Lễ tân' : `Lễ tân ${displayName}`} 👋
            </h2>
            <p className="text-sm text-slate-500 mt-0.5">Chúc bạn một ngày làm việc hiệu quả!</p>
          </div>

          <div className="flex items-center gap-6">
            <div className="relative w-80">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                <Search className="h-4 w-4 text-slate-400" />
              </div>
              <input
                type="text"
                className="block w-full pl-10 pr-8 py-2 border border-slate-200 rounded-full text-sm text-slate-700 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] bg-slate-50 focus:bg-white transition-all"
                placeholder="Tìm bệnh nhân, SĐT, mã lịch hẹn..."
              />
              <div className="absolute inset-y-0 right-0 pr-2.5 flex items-center">
                <span className="text-xs text-slate-400 bg-white border border-slate-200 px-1.5 py-0.5 rounded shadow-sm">/</span>
              </div>
            </div>

            <div className="flex items-center gap-6">
              <NotificationBell />
              <Link
                href="/receptionist/messages"
                title="Tin nhắn hỗ trợ khách hàng"
                className={`relative p-2 transition-colors rounded-xl ${
                  activePage === 'messages'
                    ? 'text-[#2563EB] bg-blue-50'
                    : 'text-slate-400 hover:text-[#2563EB] hover:bg-blue-50/60'
                }`}
              >
                <MessageSquare size={20} />
                {unreadMessages > 0 && (
                  <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center border-2 border-white">
                    {unreadMessages > 9 ? '9+' : unreadMessages}
                  </span>
                )}
              </Link>
            </div>

            <ReceptionistAccount
              fullName={currentReceptionist?.fullName}
              avatar={currentReceptionist?.avatar}
            />
          </div>
        </header>

        <div className="flex-1 overflow-auto bg-[#F8FAFC] p-6 lg:p-8">
          {children}
        </div>
      </main>
    </div>
  );
}
