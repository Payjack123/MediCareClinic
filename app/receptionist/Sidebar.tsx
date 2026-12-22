'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Home, UserCheck, Ticket, Users, CalendarDays, CalendarClock, CalendarRange,
  Search, MessageSquare, LogOut, HeartPulse, CreditCard, FileText, ShieldPlus, BarChart3, Settings, Headset
} from 'lucide-react';
import NotificationBell from '@/components/NotificationBell';
import { performLogout } from '@/lib/auth-client';

export default function ReceptionistLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const activePage = pathname.split('/').pop() || 'dashboard';

  const getLinkClass = (pageName: string) => {
    return activePage === pageName
      ? "flex items-center gap-3 px-4 py-2.5 bg-[#2563EB] text-white rounded-xl font-semibold shadow-md shadow-blue-200 transition-all duration-200 text-sm"
      : "flex items-center gap-3 px-4 py-2.5 hover:bg-blue-50/70 text-slate-600 hover:text-[#2563EB] rounded-xl font-medium transition-all duration-200 text-sm";
  };

  const getIconClass = (pageName: string) => {
    return activePage === pageName ? "text-white" : "text-slate-400";
  };

  const Subtitle = ({ children }: { children: React.ReactNode }) => (
    <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mt-4 mb-2 px-4">{children}</p>
  );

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
            <h2 className="text-xl font-bold text-slate-900">Xin chào, Lễ tân Nguyễn Thị Hương 👋</h2>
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
              <button className="relative p-2 text-slate-400 hover:text-[#2563EB] transition-colors">
                <MessageSquare size={20} />
                <span className="absolute top-1.5 right-1.5 h-4 w-4 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center border-2 border-white">
                  1
                </span>
              </button>
            </div>

            <div className="flex items-center gap-3 pl-4 border-l border-slate-200">
              <div className="h-10 w-10 rounded-full bg-blue-50 overflow-hidden relative border border-blue-200">
                <div className="w-full h-full bg-blue-100 flex items-center justify-center text-[#2563EB] font-bold">
                  NH
                </div>
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-semibold text-slate-800">Nguyễn Thị Hương</span>
                <span className="text-xs text-blue-600 font-medium">Lễ tân</span>
              </div>
            </div>
          </div>
        </header>

        <div className="flex-1 overflow-auto bg-[#F8FAFC] p-6 lg:p-8">
          {children}
        </div>
      </main>
    </div>
  );
}
