'use client';
import React, { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ChevronLeft, Loader2, Landmark, Wallet, Users, ShieldCheck, Lock, ArrowLeft,
  CheckCircle2, Copy, Check, FileText, Receipt, Clock, AlertTriangle
} from 'lucide-react';
import QRCode from 'react-qr-code';
import { getPatientBillingData, confirmInvoicePayment, checkPayment } from '@/app/patient/payments/invoices/actions';
import { notifyNotificationsUpdated } from '@/lib/notifications-client';

interface PaymentReceipt {
  invoiceCode: string;
  paymentRef: string;
  paymentDate: string;
  paymentMethod: string;
  finalAmount: number;
}

function InvoicePaymentContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = searchParams.get('id');
  const [data, setData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isProcessing, setIsSubmitting] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'BANK' | 'COUNTER'>('COUNTER');
  const [showQR, setShowQR] = useState(false);
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);
  const [copiedKey, setCopiedKey] = useState<'invoice' | 'receipt' | null>(null);

  const handleCopy = async (value: string, key: 'invoice' | 'receipt') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (showQR && id && !receipt) {
      interval = setInterval(async () => {
        try {
          const res = await checkPayment(id);
          if (res.paid) {
            clearInterval(interval);
            // Thông báo cho chuông thông báo tải lại ngay sau khi thanh toán QR thành công
            notifyNotificationsUpdated();
            setShowQR(false);
            setReceipt(
              res.data ?? {
                invoiceCode: id,
                paymentRef: `BL-${id}`,
                paymentDate: new Date().toLocaleString('vi-VN'),
                paymentMethod: 'Chuyển khoản ngân hàng',
                finalAmount: 0,
              }
            );
          }
        } catch (e) { }
      }, 3000);
    }
    return () => clearInterval(interval);
  }, [showQR, id, receipt]);

  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      const res = await getPatientBillingData();
      if (res.success && res.data) {
        setData(res.data);
      } else {
        router.push('/login');
      }
      setIsLoading(false);
    };
    fetchData();
  }, [router]);

  const handleConfirmPayment = async (rawId: number) => {
    if (paymentMethod === 'BANK') {
      setShowQR(true);
      return;
    }

    setIsSubmitting(true);
    const res = await confirmInvoicePayment(rawId);
    setIsSubmitting(false);

    if (res.success) {
      // Thông báo cho chuông thông báo tải lại ngay sau khi thanh toán tại quầy thành công
      notifyNotificationsUpdated();
      setReceipt(
        res.data ?? {
          invoiceCode: id || `HD${rawId}`,
          paymentRef: `BL-${rawId}`,
          paymentDate: new Date().toLocaleString('vi-VN'),
          paymentMethod: 'Thanh toán tại quầy (Tiền mặt)',
          finalAmount: 0,
        }
      );
    } else {
      alert(res.message);
    }
  };

  if (isLoading || !data) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="w-10 h-10 text-[#2563EB] animate-spin" />
      </div>
    );
  }

  const { invoices } = data;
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

  if (receipt) {
    const paidAmountText = receipt.finalAmount > 0
      ? receipt.finalAmount.toLocaleString('vi-VN')
      : activeInvoice.final;

    return (
      <div className="w-full max-w-2xl mx-auto space-y-6 animate-in fade-in zoom-in-95 duration-300">
        <div className="bg-white p-6 md:p-8 rounded-2xl shadow-sm border border-green-100">
          <div className="text-center pb-6 mb-6 border-b border-gray-100">
            <div className="w-20 h-20 bg-green-100 text-green-600 rounded-full flex items-center justify-center mx-auto mb-4 shadow-sm">
              <CheckCircle2 size={42} />
            </div>
            <h1 className="text-2xl font-black text-gray-900">Thanh toán thành công!</h1>
            <p className="text-sm text-gray-500 mt-1">
              Giao dịch viện phí của bạn đã được ghi nhận trên hệ thống MediCare.
            </p>
            <p className="font-black text-3xl text-[#2563EB] mt-4">
              {paidAmountText} <span className="text-2xl">₫</span>
            </p>
          </div>

          <div className="space-y-3 mb-8">
            <div className="flex items-center justify-between gap-3 p-4 rounded-xl bg-blue-50/70 border border-blue-100">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-white text-[#2563EB] flex items-center justify-center border border-blue-100 shrink-0">
                  <FileText size={20} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Mã hóa đơn</p>
                  <p className="font-black text-gray-900 text-lg truncate">{receipt.invoiceCode}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(receipt.invoiceCode, 'invoice')}
                className="px-3 py-1.5 rounded-lg bg-white border border-blue-200 text-[#2563EB] hover:bg-blue-50 text-xs font-bold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
              >
                {copiedKey === 'invoice' ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === 'invoice' ? 'Đã chép' : 'Sao chép'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 p-4 rounded-xl bg-emerald-50/70 border border-emerald-100">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-white text-emerald-600 flex items-center justify-center border border-emerald-100 shrink-0">
                  <Receipt size={20} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Mã biên lai / giao dịch</p>
                  <p className="font-black text-emerald-800 text-lg truncate">{receipt.paymentRef}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(receipt.paymentRef, 'receipt')}
                className="px-3 py-1.5 rounded-lg bg-white border border-emerald-200 text-emerald-700 hover:bg-emerald-50 text-xs font-bold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
              >
                {copiedKey === 'receipt' ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === 'receipt' ? 'Đã chép' : 'Sao chép'}
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 pt-1">
              <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100">
                <p className="text-xs text-gray-500 mb-1">Phương thức thanh toán</p>
                <p className="text-sm font-bold text-gray-900">{receipt.paymentMethod}</p>
              </div>
              <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100">
                <p className="text-xs text-gray-500 mb-1 flex items-center gap-1">
                  <Clock size={12} /> Thời gian xác nhận
                </p>
                <p className="text-sm font-bold text-gray-900">{receipt.paymentDate}</p>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <Link
              href={`/patient/payments/invoices/details?id=${receipt.invoiceCode}`}
              className="flex-1 text-center py-3.5 px-5 rounded-xl border border-gray-200 text-gray-700 font-bold text-sm hover:bg-gray-50 transition"
            >
              Xem chi tiết hóa đơn
            </Link>
            <Link
              href="/patient/payments/history"
              className="flex-1 text-center py-3.5 px-5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-bold text-sm shadow-md shadow-blue-200 transition"
            >
              Xem lịch sử thanh toán
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (showQR) {
    return (
      <div className="w-full max-w-2xl mx-auto space-y-6">
        <div className="p-8 flex-1 flex flex-col animate-in slide-in-from-right-8 bg-gray-50/50 rounded-2xl border border-gray-200">
          <div className="flex items-center gap-4 mb-6 pb-6 border-b border-gray-200">
            <button onClick={() => setShowQR(false)} className="p-2 bg-white border border-gray-200 hover:bg-gray-50 rounded-full text-gray-600 transition"><ArrowLeft size={20} /></button>
            <div>
              <h2 className="text-2xl font-black text-gray-900">Quét mã QR thanh toán</h2>
              <p className="text-gray-500 text-sm mt-1">Mở ứng dụng ngân hàng của bạn và quét mã QR bên dưới.</p>
            </div>
          </div>

          <div className="bg-white p-6 md:p-8 rounded-2xl shadow-sm border border-gray-100 flex flex-col items-center max-w-lg mx-auto w-full">
            <div className="bg-[#2563EB] text-white w-full py-4 rounded-t-xl text-center font-bold text-lg mb-6 shadow-md">
              MB Bank (Mock)
            </div>

            <div className="p-4 bg-white border-2 border-dashed border-[#2563EB] rounded-2xl shadow-sm mb-8 flex justify-center">
              <QRCode
                value={`${typeof window !== 'undefined' ? window.location.origin : ''}/mock-payment?code=${activeInvoice.id}&amount=${activeInvoice.finalRaw}`}
                size={200}
                level="M"
              />
            </div>

            <div className="w-full space-y-4 text-sm mb-8 bg-gray-50 p-6 rounded-xl border border-gray-200">
              <div className="flex justify-between items-center pb-3 border-b border-gray-200">
                <span className="text-gray-500 font-medium">Số tiền:</span>
                <strong className="text-[#2563EB] text-xl">{activeInvoice.final} ₫</strong>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-500 font-medium">Số tài khoản:</span>
                <strong className="text-gray-900 text-base tracking-wider">0968973608</strong>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-500 font-medium">Ngân hàng:</span>
                <strong className="text-gray-900">MB Bank</strong>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-500 font-medium">Nội dung bắt buộc:</span>
                <strong className="text-gray-900 bg-yellow-100 px-2 py-1 rounded">{activeInvoice.id}</strong>
              </div>
            </div>

            <button
              disabled={true}
              className="w-full bg-blue-50 text-[#2563EB] border border-blue-200 py-4 rounded-xl font-bold text-lg shadow-sm transition-all flex justify-center items-center gap-2"
            >
              <Loader2 size={24} className="animate-spin" />
              Hệ thống đang tự động xác nhận...
            </button>
            <p className="text-xs text-gray-400 mt-4 text-center">Hãy quét mã QR bằng điện thoại (Camera, Zalo) để mở giao diện thanh toán giả lập. Màn hình này sẽ tự động chuyển tiếp.</p>
          </div>
        </div>
      </div>
    );
  }

  const isOverdue = Boolean(activeInvoice.isOverdue || activeInvoice.status === 'Quá hạn');

  return (
    <div className="w-full max-w-2xl mx-auto space-y-6">
      
      {/* Tiêu đề & Breadcrumb */}
      <div>
        <h1 className="text-2xl font-black text-gray-900">Thanh toán hóa đơn</h1>
        <Link href={`/patient/payments/invoices/details?id=${activeInvoice.id}`} className="inline-flex items-center gap-1 text-[#2563EB] text-sm font-bold mt-4 hover:underline">
          <ChevronLeft size={16} /> Quay lại chi tiết hóa đơn
        </Link>
      </div>

      {isOverdue && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-start gap-3 text-red-800">
          <AlertTriangle size={20} className="text-red-600 shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-bold text-red-700">Thông báo: Hóa đơn đã quá hạn thanh toán!</p>
            <p className="text-xs text-red-700/90 mt-0.5">
              Hạn cuối là <strong>{activeInvoice.dueDateTime || activeInvoice.dueDate}</strong> (tối đa 3 ngày kể từ ngày tạo {activeInvoice.date}). Vui lòng hoàn tất thanh toán ngay.
            </p>
          </div>
        </div>
      )}

      <div className="bg-white p-6 md:p-8 rounded-2xl shadow-sm border border-gray-100 animate-in fade-in slide-in-from-bottom-4 duration-500">
        
        <div className="text-center mb-8 pb-8 border-b border-gray-100">
          <h2 className="font-bold text-gray-500 mb-2">Số tiền cần thanh toán</h2>
          <p className="font-black text-4xl xl:text-5xl text-[#2563EB]">{activeInvoice.final} <span className="text-3xl">₫</span></p>
          <p className="text-sm text-gray-500 mt-2">
            Mã hóa đơn: <strong className="text-gray-900">{activeInvoice.id}</strong> • Hạn thanh toán:{' '}
            <strong className={isOverdue ? 'text-red-600' : 'text-orange-600'}>{activeInvoice.dueDate}</strong>
          </p>
        </div>

        <h3 className="font-bold text-gray-900 mb-4 text-lg">Chọn phương thức thanh toán</h3>
        
        <div className="space-y-4 mb-8">
          


          {/* Phương thức 2 */}
          <label className={`flex gap-4 p-5 rounded-xl border-2 cursor-pointer transition-all ${paymentMethod === 'BANK' ? 'border-[#2563EB] bg-blue-50/50 shadow-sm ring-2 ring-blue-500/20 transform scale-[1.01]' : 'border-gray-100 hover:border-blue-300'}`}>
            <div className="pt-0.5">
              <input type="radio" name="paymentMethod" className="w-4 h-4 text-[#2563EB] mt-1" checked={paymentMethod === 'BANK'} onChange={() => setPaymentMethod('BANK')} />
            </div>
            <div className="flex-1">
              <p className="font-bold text-gray-900 text-base">Chuyển khoản ngân hàng</p>
              <p className="text-sm text-gray-500 mt-1">Chuyển khoản qua số tài khoản của phòng khám</p>
            </div>
            <div className="flex items-center text-[#2563EB]">
              <Landmark size={32} />
            </div>
          </label>



          {/* Phương thức 4 */}
          <label className={`flex gap-4 p-5 rounded-xl border-2 cursor-pointer transition-all ${paymentMethod === 'COUNTER' ? 'border-[#2563EB] bg-blue-50/50 shadow-sm ring-2 ring-blue-500/20 transform scale-[1.01]' : 'border-gray-100 hover:border-blue-300'}`}>
            <div className="pt-0.5">
              <input type="radio" name="paymentMethod" className="w-4 h-4 text-[#2563EB] mt-1" checked={paymentMethod === 'COUNTER'} onChange={() => setPaymentMethod('COUNTER')} />
            </div>
            <div className="flex-1">
              <p className="font-bold text-gray-900 text-base">Thanh toán tại quầy</p>
              <p className="text-sm text-gray-500 mt-1">Giao dịch trực tiếp bằng tiền mặt hoặc quẹt thẻ tại lễ tân</p>
            </div>
            <div className="flex items-center text-gray-400">
              <Users size={32} />
            </div>
          </label>

        </div>

        <button
          disabled={isProcessing || activeInvoice.status === 'Đã thanh toán'}
          onClick={() => handleConfirmPayment(activeInvoice.rawId)}
          className="w-full bg-[#2563EB] hover:bg-blue-700 text-white py-4 rounded-xl font-bold text-lg shadow-lg shadow-blue-200 transition-all flex justify-center items-center gap-2 disabled:opacity-50"
        >
          {isProcessing ? <Loader2 size={20} className="animate-spin" /> : <Lock size={20} />} 
          {activeInvoice.status === 'Đã thanh toán' ? 'Hóa đơn đã thanh toán' : `Xác nhận thanh toán ${activeInvoice.final} ₫`}
        </button>
        
        <div className="mt-5 flex items-center justify-center gap-2 text-xs text-gray-500 text-center">
          <ShieldCheck size={16} className="text-green-600" /> Toàn bộ giao dịch và thông tin thẻ được mã hóa bảo mật tuyệt đối.
        </div>

      </div>
    </div>
  );
}

export default function InvoicePaymentPage() {
  return (
    <Suspense fallback={
      <div className="flex h-full items-center justify-center">
        <Loader2 className="w-10 h-10 text-[#2563EB] animate-spin" />
      </div>
    }>
      <InvoicePaymentContent />
    </Suspense>
  );
}
