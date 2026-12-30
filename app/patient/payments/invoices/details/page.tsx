'use client';
import { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ChevronLeft, CalendarDays, Loader2, Wallet, Users, Info, Building2, FileText, User,
  CheckCircle2, Receipt, Copy, Check, AlertTriangle
} from 'lucide-react';
import { getPatientBillingData } from '@/app/patient/payments/invoices/actions';
import { notifyNotificationsUpdated } from '@/lib/notifications-client';

function InvoiceDetailContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = searchParams.get('id');
  const [data, setData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [copiedField, setCopiedField] = useState<'invoice' | 'receipt' | null>(null);

  const handleCopy = async (value: string, field: 'invoice' | 'receipt') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  useEffect(() => {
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
    fetchData();
  }, [router]);

  if (isLoading || !data) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="w-10 h-10 text-[#2563EB] animate-spin" />
      </div>
    );
  }

  const { patientInfo, invoices } = data;
  const activeInvoice = invoices.find((inv: any) => inv.id === id);

  if (!activeInvoice) {
    return (
      <div className="flex flex-col h-full items-center justify-center">
        <Wallet size={48} className="text-gray-300 mb-4" />
        <p className="text-gray-500 font-medium">Không tìm thấy hóa đơn này.</p>
        <Link href="/patient/payments/invoices/pending" className="mt-4 text-[#2563EB] hover:underline font-bold">
          Quay lại danh sách
        </Link>
      </div>
    );
  }

  const isAwaitingConfirmation = Boolean(
    activeInvoice.isAwaitingConfirmation || activeInvoice.status === 'Chờ lễ tân xác nhận'
  );
  const isOverdue = Boolean(activeInvoice.isOverdue || activeInvoice.status === 'Quá hạn');

  return (
    <div className="w-full max-w-4xl mx-auto space-y-6">
      
      {/* Tiêu đề & Breadcrumb */}
      <div>
        <h1 className="text-2xl font-black text-gray-900">Chi tiết hóa đơn {activeInvoice.id}</h1>
        <Link href="/patient/payments/invoices/pending" className="inline-flex items-center gap-1 text-[#2563EB] text-sm font-bold mt-4 hover:underline">
          <ChevronLeft size={16} /> Quay lại danh sách
        </Link>
      </div>

      {isAwaitingConfirmation && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 md:p-5 flex items-start gap-3 text-blue-900 shadow-sm animate-in fade-in duration-300">
          <div className="p-2 bg-blue-100 text-[#2563EB] rounded-xl shrink-0">
            <Building2 size={20} />
          </div>
          <div className="space-y-1">
            <p className="font-bold text-sm md:text-base text-blue-800">
              Đang chờ lễ tân xác nhận thanh toán tại quầy
            </p>
            <p className="text-xs md:text-sm text-blue-800/90 leading-relaxed">
              Bạn đã gửi yêu cầu thanh toán cho hóa đơn <strong>{activeInvoice.id}</strong> ({activeInvoice.paymentMethod === 'Chuyển khoản' ? 'Chuyển khoản ngân hàng' : 'Thanh toán tại quầy'}). Vui lòng đến quầy lễ tân để nhân viên đối chiếu và bấm xác nhận hoàn tất hóa đơn.
            </p>
          </div>
        </div>
      )}

      {isOverdue && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 md:p-5 flex items-start gap-3 text-red-800 shadow-sm animate-in fade-in duration-300">
          <div className="p-2 bg-red-100 text-red-600 rounded-xl shrink-0">
            <AlertTriangle size={20} />
          </div>
          <div className="space-y-1">
            <p className="font-bold text-sm md:text-base text-red-700">
              Thông báo: Hóa đơn đã quá hạn thanh toán!
            </p>
            <p className="text-xs md:text-sm text-red-700/90 leading-relaxed">
              Hóa đơn <strong>{activeInvoice.id}</strong> đã vượt quá thời hạn thanh toán tối đa 3 ngày kể từ ngày tạo ({activeInvoice.date} — hạn cuối: <strong>{activeInvoice.dueDateTime || activeInvoice.dueDate}</strong>). Vui lòng thanh toán ngay để hoàn tất công nợ viện phí.
            </p>
          </div>
        </div>
      )}

      <div className="bg-white p-6 md:p-8 rounded-2xl shadow-sm border border-gray-100 animate-in fade-in slide-in-from-bottom-4 duration-500">
        
        <div className="flex items-center justify-between mb-8 pb-6 border-b border-gray-100">
          <h2 className="font-bold text-xl text-gray-900">Thông tin chi tiết</h2>
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-bold ${
              isAwaitingConfirmation
                ? 'bg-blue-100 text-blue-700 border border-blue-200'
                : isOverdue
                  ? 'bg-red-100 text-red-700 border border-red-200'
                  : activeInvoice.status === 'Hủy' || activeInvoice.status === 'Đã hủy'
                    ? 'bg-gray-100 text-gray-600 border border-gray-200'
                    : activeInvoice.status === 'Chờ thanh toán' || activeInvoice.status === 'Chưa thanh toán'
                      ? 'bg-orange-100 text-orange-700'
                      : 'bg-green-100 text-green-700'
            }`}
          >
            {!isAwaitingConfirmation && isOverdue && <AlertTriangle size={15} />}
            {isAwaitingConfirmation
              ? 'Chờ lễ tân xác nhận'
              : isOverdue
                ? 'Đã quá hạn'
                : activeInvoice.status}
          </span>
        </div>

        {/* Metadata Hóa đơn */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mb-8">
          <div>
            <p className="text-sm text-gray-500 flex items-center gap-1.5 mb-1"><FileText size={16}/> Mã hóa đơn</p>
            <p className="font-bold text-gray-900 text-lg">{activeInvoice.id}</p>
          </div>
          <div>
            <p className="text-sm text-gray-500 flex items-center gap-1.5 mb-1"><CalendarDays size={16}/> Ngày tạo</p>
            <p className="font-bold text-gray-900 text-lg">{activeInvoice.date}</p>
          </div>
          <div>
            <p className="text-sm text-gray-500 flex items-center gap-1.5 mb-1"><CalendarDays size={16}/> Hạn thanh toán</p>
            <p className={`font-bold text-lg ${activeInvoice.status === 'Đã thanh toán' ? 'text-gray-800' : 'text-red-500'}`}>
              {activeInvoice.dueDate}
            </p>
            {isOverdue && (
              <p className="text-xs mt-0.5 font-semibold text-red-600">
                Đã quá hạn ({activeInvoice.overdueDays || 1} ngày)
              </p>
            )}
          </div>
          <div>
            <p className="text-sm text-gray-500 flex items-center gap-1.5 mb-1"><Building2 size={16}/> Cơ sở khám</p>
            <p className="font-bold text-gray-900 text-lg">{activeInvoice.facility}</p>
          </div>
        </div>

        {/* Bệnh nhân & Bác sĩ */}
        <div className="flex flex-col md:flex-row gap-6 mb-8">
          <div className="flex-1 bg-blue-50/50 p-5 rounded-xl border border-blue-100">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 bg-blue-100 text-[#2563EB] rounded-lg"><User size={20} /></div>
              <h3 className="font-bold text-gray-900">Người bệnh</h3>
            </div>
            <div className="space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-gray-500">Họ và tên</span><span className="font-bold text-gray-900">{patientInfo.name}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Mã bệnh nhân</span><span className="font-bold text-gray-900">{patientInfo.code}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Ngày sinh</span><span className="font-bold text-gray-900">{patientInfo.dob}</span></div>
            </div>
          </div>
          <div className="flex-1 bg-indigo-50/50 p-5 rounded-xl border border-indigo-100">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 bg-indigo-100 text-indigo-600 rounded-lg"><Users size={20} /></div>
              <h3 className="font-bold text-gray-900">Bác sĩ phụ trách</h3>
            </div>
            <div className="space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-gray-500">Bác sĩ</span><span className="font-bold text-gray-900">{activeInvoice.doctor}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Chuyên khoa</span><span className="font-bold text-gray-900">{activeInvoice.specialty}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Số hồ sơ</span><span className="font-bold text-gray-900">HS{activeInvoice.id.replace('HD', '')}</span></div>
            </div>
          </div>
        </div>

        {/* Danh sách dịch vụ */}
        <div className="mb-8">
          <h3 className="font-bold text-gray-900 mb-4 text-lg">Chi tiết dịch vụ</h3>
          <div className="overflow-hidden rounded-xl border border-gray-200">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-gray-500 bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-5 py-4 font-bold">STT</th>
                  <th className="px-5 py-4 font-bold">Dịch vụ</th>
                  <th className="px-5 py-4 font-bold text-right">Đơn giá</th>
                  <th className="px-5 py-4 font-bold text-center">SL</th>
                  <th className="px-5 py-4 font-bold text-right">Thành tiền</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {activeInvoice.details?.length > 0 ? (
                  activeInvoice.details.map((item: any, idx: number) => (
                    <tr key={idx} className="hover:bg-gray-50/50">
                      <td className="px-5 py-4 text-gray-500">{idx + 1}</td>
                      <td className="px-5 py-4 font-medium text-gray-900">{item.name}</td>
                      <td className="px-5 py-4 text-right">{item.price} ₫</td>
                      <td className="px-5 py-4 text-center">{item.quantity || 1}</td>
                      <td className="px-5 py-4 text-right font-medium text-gray-900">{item.total || item.price} ₫</td>
                    </tr>
                  ))
                ) : (
                    <tr className="hover:bg-gray-50/50">
                      <td className="px-5 py-4 text-gray-500">1</td>
                      <td className="px-5 py-4 font-medium text-gray-900">Khám bệnh & Thuốc</td>
                      <td className="px-5 py-4 text-right">{activeInvoice.total} ₫</td>
                      <td className="px-5 py-4 text-center">1</td>
                      <td className="px-5 py-4 text-right font-medium text-gray-900">{activeInvoice.total} ₫</td>
                    </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Summary */}
        <div className="flex flex-col items-end gap-3 text-sm pt-6 border-t border-gray-200">
          <div className="flex justify-between w-full md:w-80">
            <span className="text-gray-500 text-base">Tổng tiền dịch vụ</span>
            <span className="font-bold text-gray-900 text-base">{activeInvoice.total} ₫</span>
          </div>
          <div className="flex justify-between w-full md:w-80">
            <span className="text-gray-500 text-base">
              Bảo hiểm chi trả {activeInvoice.insurancePercent ? `(${activeInvoice.insurancePercent}%)` : ''}
            </span>
            <span className="font-bold text-green-600 text-base">- {activeInvoice.insurance} ₫</span>
          </div>
          <div className="flex justify-between w-full md:w-80 pt-4 border-t border-gray-200 mt-2">
            <span className="font-bold text-gray-900 text-lg">Cần thanh toán</span>
            <span className="font-black text-3xl text-[#2563EB]">{activeInvoice.final} ₫</span>
          </div>
        </div>

        {activeInvoice.status === 'Hủy' || activeInvoice.status === 'Đã hủy' ? (
          <div className="mt-8 pt-6 border-t border-gray-100">
            <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 text-sm text-gray-600 flex items-center gap-2">
              <Info size={18} className="shrink-0 text-gray-500" />
              Hóa đơn này đã được hủy do lịch khám bị hủy trước khi hoàn tất khám. Bạn không cần thanh toán hóa đơn này.
            </div>
          </div>
        ) : activeInvoice.status === 'Đã thanh toán' ? (
          <div className="mt-8 pt-6 border-t border-gray-100">
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2 text-emerald-700 font-bold text-sm">
                <CheckCircle2 size={18} />
                Thông tin xác nhận thanh toán
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
                <div className="bg-white rounded-xl p-3 border border-emerald-100">
                  <p className="text-xs text-gray-500 mb-1">Mã hóa đơn</p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-gray-900 truncate">{activeInvoice.id}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(activeInvoice.id, 'invoice')}
                      className="text-[#2563EB] hover:text-blue-700 shrink-0 cursor-pointer"
                      title="Sao chép mã hóa đơn"
                    >
                      {copiedField === 'invoice' ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                </div>
                <div className="bg-white rounded-xl p-3 border border-emerald-100">
                  <p className="text-xs text-gray-500 mb-1 flex items-center gap-1">
                    <Receipt size={12} /> Mã biên lai / GD
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-emerald-700 truncate">
                      {activeInvoice.paymentRef || `BL-${activeInvoice.id}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(activeInvoice.paymentRef || `BL-${activeInvoice.id}`, 'receipt')}
                      className="text-emerald-600 hover:text-emerald-700 shrink-0 cursor-pointer"
                      title="Sao chép mã biên lai"
                    >
                      {copiedField === 'receipt' ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                </div>
                <div className="bg-white rounded-xl p-3 border border-emerald-100">
                  <p className="text-xs text-gray-500 mb-1">Phương thức</p>
                  <p className="font-bold text-gray-900">{activeInvoice.paymentMethod || 'Đã thanh toán'}</p>
                </div>
                <div className="bg-white rounded-xl p-3 border border-emerald-100">
                  <p className="text-xs text-gray-500 mb-1">Thời gian thanh toán</p>
                  <p className="font-bold text-gray-900">{activeInvoice.paymentDate}</p>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-8 pt-6 border-t border-gray-100 flex flex-col md:flex-row items-center justify-between gap-4">
            {isAwaitingConfirmation ? (
              <div className="flex items-center gap-2 text-sm text-blue-800 bg-blue-50 px-4 py-2.5 rounded-lg border border-blue-200 font-semibold w-full md:w-auto">
                <Building2 size={18} className="shrink-0 text-[#2563EB]" />
                Vui lòng đến quầy lễ tân cung cấp mã hóa đơn {activeInvoice.id} để hoàn tất xác nhận.
              </div>
            ) : isOverdue ? (
              <div className="flex items-center gap-2 text-sm text-red-700 bg-red-50 px-4 py-2.5 rounded-lg border border-red-200 font-semibold w-full md:w-auto">
                <AlertTriangle size={18} className="shrink-0" />
                Hóa đơn đã quá hạn thanh toán (hạn cuối: {activeInvoice.dueDateTime || activeInvoice.dueDate}). Vui lòng thanh toán ngay.
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-orange-600 bg-orange-50 px-4 py-2 rounded-lg border border-orange-100 w-full md:w-auto">
                <Info size={18} className="shrink-0" />
                Vui lòng thanh toán trước hạn ({activeInvoice.dueDate})
              </div>
            )}
            
            <button 
              onClick={() => router.push(`/patient/payments/invoices/checkout?id=${activeInvoice.id}`)}
              className={`w-full md:w-auto text-white px-8 py-3.5 rounded-xl font-bold shadow-lg transition-all cursor-pointer ${
                isAwaitingConfirmation
                  ? 'bg-[#2563EB] hover:bg-blue-700 shadow-blue-200'
                  : isOverdue
                    ? 'bg-red-600 hover:bg-red-700 shadow-red-200'
                    : 'bg-[#2563EB] hover:bg-blue-700 shadow-blue-200'
              }`}
            >
              {isAwaitingConfirmation
                ? 'Xem trạng thái chờ lễ tân xác nhận'
                : isOverdue
                  ? 'Thanh toán ngay'
                  : 'Tiếp tục thanh toán'}
            </button>
          </div>
        )}

      </div>
    </div>
  );
}

export default function InvoiceDetailPage() {
  return (
    <Suspense fallback={
      <div className="flex h-full items-center justify-center">
        <Loader2 className="w-10 h-10 text-[#2563EB] animate-spin" />
      </div>
    }>
      <InvoiceDetailContent />
    </Suspense>
  );
}
