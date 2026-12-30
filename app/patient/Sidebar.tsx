'use client';
import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  LayoutDashboard, CalendarDays, CalendarCheck, FileText, Pill, HeartPulse,
  Settings, LogOut, Activity, Wallet, History, MessageSquare, Bell
} from 'lucide-react';
import { performLogout } from '@/lib/auth-client';
import { getMyUnreadNotificationCount } from '@/app/actions/notifications';
import { NOTIFICATIONS_REFRESH_EVENT } from '@/lib/notifications-client';

export default function PatientSidebar({ activePage }: { activePage: string }) {
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  const sidebarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const savedScroll = sessionStorage.getItem('patientSidebarScroll');
    if (savedScroll && sidebarRef.current) {
      sidebarRef.current.scrollTop = Number(savedScroll);
    }
  }, []);

  useEffect(() => {
    let active = true;

    const loadUnread = async () => {
      try {
        const res = await fetch('/api/support-chat', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (active && data.success) {
          setUnreadMessages(data.thread?.unreadByVisitor ?? 0);
        }
      } catch {
        // Bỏ qua lỗi mạng tạm thời
      }
    };

    loadUnread();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadUnread();
      }
    }, 6000);

    const handleUpdated = (event: Event) => {
      const customEvent = event as CustomEvent<{ unreadByVisitor?: number }>;
      if (typeof customEvent.detail?.unreadByVisitor === 'number') {
        setUnreadMessages(customEvent.detail.unreadByVisitor);
      } else {
        loadUnread();
      }
    };

    window.addEventListener('medicare:patient-chat-updated', handleUpdated);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('medicare:patient-chat-updated', handleUpdated);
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
        // Bỏ qua lỗi mạng tạm thời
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

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    sessionStorage.setItem('patientSidebarScroll', e.currentTarget.scrollTop.toString());
  };

  const handleLogout = async () => {
    await performLogout('/login');
  };

  const getMenuItemClass = (pageName: string) => {
    return activePage === pageName
      ? "flex items-center gap-3 px-4 py-3 bg-[#2563EB] text-white rounded-2xl font-bold shadow-md shadow-blue-200 transition-all text-sm"
      : "flex items-center gap-3 px-4 py-3 text-gray-600 hover:bg-gray-50 hover:text-[#2563EB] rounded-2xl transition-all text-sm font-semibold";
  };


  return (
    <aside className="w-64 bg-white border-r border-gray-200 flex flex-col h-screen sticky top-0 shrink-0 shadow-sm z-20">
      <div className="h-20 flex items-center px-6 border-b border-gray-100 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-blue-50 flex items-center justify-center text-blue-600">
            <HeartPulse size={26} strokeWidth={2.5} />
          </div>
          <div className="flex flex-col">
            <span className="font-extrabold text-xl text-blue-700 tracking-tight">MediCare</span>
            <span className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Hệ thống phòng khám</span>
          </div>
        </div>
      </div>

      <div
        ref={sidebarRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto py-6 flex flex-col gap-2 px-4 custom-scrollbar"
      >
        <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2 px-2">Tổng quan</p>
        <Link href="/patient/dashboard" className={getMenuItemClass('dashboard')}>
          <LayoutDashboard size={18} /> Dashboard
        </Link>
        <Link href="/patient/messages" className={getMenuItemClass('messages')}>
          <MessageSquare size={18} />
          <span className="flex-1">Tin nhắn hỗ trợ</span>
          {unreadMessages > 0 && (
            <span
              className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full ${activePage === 'messages'
                ? 'bg-white text-[#2563EB]'
                : 'bg-red-500 text-white'
                }`}
            >
              {unreadMessages > 99 ? '99+' : unreadMessages}
            </span>
          )}
        </Link>
        <Link href="/patient/notifications" className={getMenuItemClass('notifications')}>
          <Bell size={18} />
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

        <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mt-4 mb-2 px-2">Lịch hẹn</p>
        <Link href="/patient/appointments" className={getMenuItemClass('appointments')}>
          <CalendarDays size={18} /> Đặt lịch khám
        </Link>
        <Link href="/patient/my-appointments" className={getMenuItemClass('my-appointments')}>
          <CalendarCheck size={18} /> Lịch hẹn của tôi
        </Link>
        <Link href="/patient/medical-history" className={getMenuItemClass('medical-history')}>
          <History size={18} /> Lịch sử khám
        </Link>

        <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mt-4 mb-2 px-2">Hồ sơ bệnh án</p>
        <Link href="/patient/records" className={getMenuItemClass('records')}>
          <HeartPulse size={18} /> Hồ sơ sức khỏe
        </Link>
        <Link href="/patient/medical-record" className={getMenuItemClass('medical-record')}>
          <FileText size={18} /> Hồ sơ bệnh án
        </Link>

        <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mt-4 mb-2 px-2">Xét nghiệm</p>
        <Link href="/patient/test-results" className={getMenuItemClass('test-results')}>
          <Activity size={18} /> Kết quả xét nghiệm
        </Link>

        <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mt-4 mb-2 px-2">Đơn thuốc</p>
        <Link href="/patient/prescriptions" className={getMenuItemClass('prescriptions')}>
          <Pill size={18} /> Đơn thuốc của tôi
        </Link>

        <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mt-4 mb-2 px-2">Thu phí</p>
        <Link href="/patient/payments/history" className={getMenuItemClass('history')}>
          <FileText size={18} /> Danh sách hóa đơn
        </Link>
        <Link href="/patient/payments/invoices/pending" className={getMenuItemClass('invoices')}>
          <Wallet size={18} /> Thanh toán viện phí
        </Link>
        <Link href="/patient/payments/insurance" className={getMenuItemClass('insurance')}>
          <HeartPulse size={18} /> Bảo hiểm y tế
        </Link>

        <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mt-4 mb-2 px-2">Tài khoản</p>
        <Link href="/patient/settings" className={getMenuItemClass('settings')}>
          <Settings size={18} /> Cài đặt cá nhân
        </Link>
      </div>

      <div className="p-4 border-t border-gray-100">
        <button onClick={handleLogout} className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-red-50 text-red-600 hover:bg-red-100 rounded-2xl transition-all text-sm font-bold">
          <LogOut size={18} /> Đăng xuất
        </button>
      </div>
    </aside>
  );
}
