'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ChevronLeft, CalendarDays, Loader2, Wallet, Building2, AlertTriangle, Clock
} from 'lucide-react';
import { getPatientBillingData } from '@/app/patient/payments/invoices/actions';
import { notifyNotificationsUpdated } from '@/lib/notifications-client';

export default function PatientBillingPage() {
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);

  const fetchData = async () => {
    setIsLoading(true);
    const res = await getPatientBillingData();
    if (res.success && res.data) {
      setData(res.data);
      if (res.data.kpis?.overdueCount > 0) {
        notifyNotificationsUpdated();
      }
    } else {
      router.push('/login');
    }
    setIsLoading(false);
  };

  useEffect(() => {
    fetchData();
  }, [router]);

  if (isLoading || !data) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="w-10 h-10 text-[#2563EB] animate-spin" />
      </div>
    );
  }

  const { invoices } = data;
  const pendingInvoices = invoices.filter(
    (inv: any) =>
      inv.status === 'Chờ thanh toán' ||
      inv.status === 'Chưa thanh toán' ||
      inv.status === 'Quá hạn' ||
      inv.status === 'Chờ lễ tân xác nhận' ||
      inv.isAwaitingConfirmation
  );
  const overdueInvoices = pendingInvoices.filter(
    (inv: any) => inv.isOverdue || inv.status === 'Quá hạn'
  );
  const awaitingConfirmationInvoices = pendingInvoices.filter(
    (inv: any) => inv.isAwaitingConfirmation || inv.status === 'Chờ lễ tân xác nhận'
  );

  return (
    <div className="w-full max-w-[1600px] xl:max-w-none mx-auto space-y-6">
      
      {/* Tiêu đề & Breadcrumb */}
      <div>
        <h1 className="text-2xl font-black text-gray-900">Thanh toán viện phí</h1>
        <p className="text-gray-500 text-sm mt-1">Xem chi tiết và thanh toán các khoản phí khám chữa bệnh</p>
        
        <Link href="/patient/payments/history" className="inline-flex items-center gap-1 text-[#2563EB] text-sm font-bold mt-4 hover:underline">
          <ChevronLeft size={16} /> Xem lịch sử thanh toán
        </Link>
      </div>

      {awaitingConfirmationInvoices.length > 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 md:p-5 flex items-start gap-3 text-blue-900 shadow-sm">
          <div className="p-2 bg-blue-100 text-[#2563EB] rounded-xl shrink-0">
            <Building2 size={20} />
          </div>
          <div className="space-y-1">
            <p className="font-bold text-sm md:text-base text-blue-800">
              Bạn có {awaitingConfirmationInvoices.length} hóa đơn đang chờ lễ tân xác nhận thanh toán!
            </p>
            <p className="text-xs md:text-sm text-blue-800/90">
              Vui lòng đến quầy lễ tân cung cấp mã hóa đơn ({awaitingConfirmationInvoices.map((inv: any) => inv.id).join(', ')}) để lễ tân đối chiếu và xác nhận hoàn tất.
            </p>
          </div>
        </div>
      )}

      {overdueInvoices.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 md:p-5 flex items-start gap-3 text-red-800 shadow-sm">
          <div className="p-2 bg-red-100 text-red-600 rounded-xl shrink-0">
            <AlertTriangle size={20} />
          </div>
          <div className="space-y-1">
            <p className="font-bold text-sm md:text-base text-red-700">
              Thông báo: Bạn có {overdueInvoices.length} hóa đơn đã quá hạn thanh toán!
            </p>
            <p className="text-xs md:text-sm text-red-700/90">
              Hóa đơn quá thời hạn thanh toán tối đa 3 ngày kể từ ngày tạo ({overdueInvoices.map((inv: any) => inv.id).join(', ')}). Vui lòng chọn hóa đơn để thanh toán ngay.
            </p>
          </div>
        </div>
      )}

      {/* DANH SÁCH CHỜ THANH TOÁN */}
      {pendingInvoices.length > 0 ? (
        <div className="animate-in fade-in duration-500">
          <h2 className="font-bold text-gray-900 mb-4 flex items-center gap-2">
            <Wallet size={20} className="text-[#2563EB]" /> Hóa đơn cần thanh toán ({pendingInvoices.length})
          </h2>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {pendingInvoices.map((inv: any) => {
              const isAwaiting = Boolean(inv.isAwaitingConfirmation || inv.status === 'Chờ lễ tân xác nhận');
              const isOverdue = Boolean(inv.isOverdue || inv.status === 'Quá hạn');
              return (
                <div 
                  key={inv.id} 
                  onClick={() =>
                    router.push(
                      isAwaiting
                        ? `/patient/payments/invoices/checkout?id=${inv.id}`
                        : `/patient/payments/invoices/details?id=${inv.id}`
                    )
                  }
                  className={`p-5 rounded-2xl border cursor-pointer transition-all duration-300 hover:shadow-md hover:scale-[1.02] ${
                    isAwaiting
                      ? 'border-blue-200 bg-blue-50/30 hover:border-[#2563EB]'
                      : isOverdue
                        ? 'border-red-200 bg-red-50/20 hover:border-red-400'
                        : 'border-gray-200 bg-white hover:border-[#2563EB] hover:bg-blue-50/30'
                  }`}
                >
                  <div className="flex justify-between items-start gap-2 mb-3">
                    <span className="font-black text-gray-900">{inv.id}</span>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-bold ${
                        isAwaiting
                          ? 'bg-blue-100 text-blue-700 border border-blue-200'
                          : isOverdue
                            ? 'bg-red-100 text-red-700 border border-red-200'
                            : 'bg-orange-100 text-orange-700'
                      }`}
                    >
                      {!isAwaiting && isOverdue && <AlertTriangle size={11} />}
                      {isAwaiting ? 'Chờ lễ tân xác nhận' : isOverdue ? 'Đã quá hạn' : inv.status}
                    </span>
                  </div>
                  <div className="space-y-1.5 mb-4">
                    <p className="text-xs text-gray-500 flex items-center gap-1.5"><CalendarDays size={14}/> Ngày tạo: {inv.date}</p>
                    <p className={`text-xs flex items-center gap-1.5 font-semibold ${isOverdue ? 'text-red-600' : 'text-orange-600'}`}>
                      <Clock size={14}/> Hạn TT: {inv.dueDate}{isOverdue ? ` (Quá hạn ${inv.overdueDays || 1} ngày)` : ''}
                    </p>
                    <p className="text-xs text-gray-500 flex items-center gap-1.5"><Building2 size={14}/> {inv.facility}</p>
                  </div>
                  <div className="pt-3 border-t border-gray-100/80">
                      <p className="text-[10px] text-gray-400 mb-0.5">Tổng thanh toán</p>
                      <p className={`font-black text-lg ${isOverdue ? 'text-red-600' : 'text-[#2563EB]'}`}>{inv.final} ₫</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="bg-white p-12 rounded-2xl shadow-sm border border-gray-100 text-center animate-in fade-in duration-500">
          <Wallet size={48} className="mx-auto text-gray-300 mb-4" />
          <p className="text-gray-500 font-medium">Bạn không có hóa đơn nào đang chờ thanh toán.</p>
        </div>
      )}



    </div>
  );
}