'use client';
import React, { useState, useEffect } from 'react';
import { Bell, Search } from 'lucide-react';
import PatientSidebar from '@/app/patient/Sidebar';
import { getPatientBillingData } from '@/app/patient/payments/invoices/actions';
import { useRouter } from 'next/navigation';
import PatientAccount from '@/components/PatientAccount';
import NotificationBell from '@/components/NotificationBell';

export default function InvoicesLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [patientInfo, setPatientInfo] = useState<any>(null);

  useEffect(() => {
    const fetchUser = async () => {
      const res = await getPatientBillingData();
      if (res.success && res.data) {
        setPatientInfo(res.data.patientInfo);
      } else {
        router.push('/login');
      }
    };
    fetchUser();
  }, [router]);

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] font-sans text-gray-800 overflow-hidden">
      <PatientSidebar activePage="invoices" />

      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* TOP HEADER */}
        <header className="h-20 bg-white/80 backdrop-blur-md border-b border-gray-200 flex items-center justify-between px-8 shrink-0 z-30">
          <div className="flex items-center w-full max-w-xl relative">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
            <input 
              type="text" 
              placeholder="Tìm bác sĩ, chuyên khoa, dịch vụ..." 
              className="w-full pl-11 pr-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-[#2563EB] focus:bg-white outline-none transition-all shadow-sm"
            />
          </div>
          <div className="flex items-center gap-5 ml-auto">
            {/* Nút chuông thông báo và bảng danh sách thông báo */}
            <NotificationBell />
            {patientInfo && (
              <PatientAccount fullName={patientInfo.name} />
            )}
          </div>
        </header>

        {/* SCROLLABLE CONTENT */}
        <div className="flex-1 overflow-y-auto p-6 md:p-8 custom-scrollbar">
          {children}
        </div>
      </main>
    </div>
  );
}
