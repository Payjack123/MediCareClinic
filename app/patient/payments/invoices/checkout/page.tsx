'use client';
import { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ChevronLeft, Loader2, Landmark, Wallet, Users, ShieldCheck, Lock, ArrowLeft,
  CheckCircle2, Copy, Check, FileText, Receipt, Clock, AlertTriangle,
  Building2, RefreshCw, QrCode, Info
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

interface PendingConfirmationInfo {
  invoiceCode: string;
  paymentMethod: string;
  requestedAt: string;
  finalAmount: number;
}

interface BillingInvoiceItem {
  id: string;
  rawId: number;
  date: string;
  dueDate: string;
  dueDateTime: string;
  isAwaitingConfirmation: boolean;
  isOverdue: boolean;
  overdueDays: number;
  remainingDays: number;
  final: string;
  finalRaw: number;
  status: string;
  paymentDate: string;
  requestedAt: string | null;
  paymentMethod: string | null;
  paymentRef: string | null;
}

interface BillingDataPayload {
  invoices: BillingInvoiceItem[];
}

function InvoicePaymentContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = searchParams.get('id');
  const [data, setData] = useState<BillingDataPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isProcessing, setIsSubmitting] = useState(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [lastCheckedText, setLastCheckedText] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'BANK' | 'COUNTER'>('COUNTER');
  const [showQR, setShowQR] = useState(false);
  const [overrideStatus, setOverrideStatus] = useState<'AWAITING' | 'UNPAID' | 'PAID' | null>(null);
  const [awaitingInfo, setAwaitingInfo] = useState<PendingConfirmationInfo | null>(null);
  const [rejectedMessage, setRejectedMessage] = useState<string | null>(null);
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
    let active = true;
    const fetchData = async () => {
      const res = await getPatientBillingData();
      if (!active) return;
      if (res.success && res.data) {
        setData(res.data);
      } else {
        router.push('/login');
      }
      setIsLoading(false);
    };
    fetchData();
    return () => {
      active = false;
    };
  }, [router]);

  const activeInvoice = data?.invoices?.find((inv) => inv.id === id) ?? null;

  const isAwaitingConfirmation =
    overrideStatus === 'AWAITING' ||
    (overrideStatus === null && Boolean(activeInvoice?.isAwaitingConfirmation));

  const effectiveAwaitingInfo: PendingConfirmationInfo | null = isAwaitingConfirmation
    ? awaitingInfo ??
    (activeInvoice
      ? {
        invoiceCode: activeInvoice.id,
        paymentMethod:
          activeInvoice.paymentMethod === 'Chuyển khoản'
            ? 'Chuyển khoản ngân hàng'
            : 'Thanh toán tại quầy (Tiền mặt)',
        requestedAt: activeInvoice.requestedAt || activeInvoice.date,
        finalAmount: activeInvoice.finalRaw,
      }
      : null)
    : null;

  // Polling 3 giây khi đang mở QR hoặc đang chờ lễ tân xác nhận tại quầy
  useEffect(() => {
    let interval: NodeJS.Timeout | undefined;
    if ((showQR || isAwaitingConfirmation) && id && !receipt) {
      interval = setInterval(async () => {
        try {
          const res = await checkPayment(id);
          if (res.paid) {
            clearInterval(interval);
            notifyNotificationsUpdated();
            setShowQR(false);
            setOverrideStatus('PAID');
            setAwaitingInfo(null);
            setRejectedMessage(null);
            setReceipt(
              res.data ?? {
                invoiceCode: id,
                paymentRef: `BL-${id}`,
                paymentDate: new Date().toLocaleString('vi-VN'),
                paymentMethod: 'Đã xác nhận tại quầy lễ tân',
                finalAmount: 0,
              }
            );
          } else if (showQR && res.awaitingConfirmation && res.pendingData) {
            notifyNotificationsUpdated();
            setShowQR(false);
            setOverrideStatus('AWAITING');
            setAwaitingInfo(res.pendingData);
            setRejectedMessage(null);
          } else if (isAwaitingConfirmation && !showQR && !res.awaitingConfirmation && !res.paid) {
            notifyNotificationsUpdated();
            setOverrideStatus('UNPAID');
            setAwaitingInfo(null);
            setRejectedMessage(
              'Lễ tân chưa xác nhận thanh toán cho hóa đơn này (chưa ghi nhận đủ tiền tại quầy / tài khoản). Vui lòng đến quầy lễ tân đối chiếu và thực hiện lại.'
            );
          }
        } catch {
          // Ignore transient polling error
        }
      }, 3000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [showQR, isAwaitingConfirmation, id, receipt]);

  const handleManualCheckStatus = async () => {
    if (!id || isCheckingStatus) return;
    setIsCheckingStatus(true);
    try {
      const res = await checkPayment(id);
      if (res.paid) {
        notifyNotificationsUpdated();
        setShowQR(false);
        setOverrideStatus('PAID');
        setAwaitingInfo(null);
        setRejectedMessage(null);
        setReceipt(
          res.data ?? {
            invoiceCode: id,
            paymentRef: `BL-${id}`,
            paymentDate: new Date().toLocaleString('vi-VN'),
            paymentMethod: 'Đã xác nhận tại quầy lễ tân',
            finalAmount: activeInvoice?.finalRaw ?? 0,
          }
        );
      } else if (!res.awaitingConfirmation) {
        notifyNotificationsUpdated();
        setOverrideStatus('UNPAID');
        setAwaitingInfo(null);
        setRejectedMessage(
          'Lễ tân chưa xác nhận thanh toán cho hóa đơn này (chưa ghi nhận đủ tiền tại quầy / tài khoản). Vui lòng kiểm tra và thực hiện lại.'
        );
      } else {
        setLastCheckedText(
          `Đã kiểm tra lúc ${new Date().toLocaleTimeString('vi-VN')} — vẫn đang chờ lễ tân xác nhận.`
        );
      }
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const handleRequestReceptionistConfirmation = async (
    rawId: number,
    method: 'BANK' | 'COUNTER'
  ) => {
    setIsSubmitting(true);
    setRejectedMessage(null);
    const res = await confirmInvoicePayment(rawId, method);
    setIsSubmitting(false);

    if (res.success && res.data) {
      notifyNotificationsUpdated();
      setShowQR(false);
      setOverrideStatus('AWAITING');
      setAwaitingInfo({
        invoiceCode: res.data.invoiceCode,
        paymentMethod: res.data.paymentMethod,
        requestedAt: res.data.requestedAt,
        finalAmount: res.data.finalAmount,
      });
    } else {
      alert(res.message || 'Không thể gửi yêu cầu xác nhận lúc này.');
    }
  };

  const handlePrimaryCheckoutClick = async (rawId: number) => {
    if (paymentMethod === 'BANK') {
      setRejectedMessage(null);
      setShowQR(true);
      return;
    }
    await handleRequestReceptionistConfirmation(rawId, 'COUNTER');
  };

  if (isLoading || !data) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="w-10 h-10 text-[#2563EB] animate-spin" />
      </div>
    );
  }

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

  // Nếu hóa đơn đã thanh toán từ trước (hoặc vừa được lễ tân xác nhận)
  const resolvedReceipt: PaymentReceipt | null =
    receipt ??
    (activeInvoice.status === 'Đã thanh toán'
      ? {
        invoiceCode: activeInvoice.id,
        paymentRef: activeInvoice.paymentRef || `BL-${activeInvoice.id}`,
        paymentDate: activeInvoice.paymentDate,
        paymentMethod: activeInvoice.paymentMethod || 'Đã xác nhận tại quầy lễ tân',
        finalAmount: activeInvoice.finalRaw,
      }
      : null);

  if (resolvedReceipt) {
    const paidAmountText =
      resolvedReceipt.finalAmount >= 0
        ? resolvedReceipt.finalAmount.toLocaleString('vi-VN')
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
              Lễ tân đã xác nhận giao dịch viện phí của bạn trên hệ thống MediCare.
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
                  <p className="font-black text-gray-900 text-lg truncate">{resolvedReceipt.invoiceCode}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(resolvedReceipt.invoiceCode, 'invoice')}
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
                  <p className="font-black text-emerald-800 text-lg truncate">{resolvedReceipt.paymentRef}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(resolvedReceipt.paymentRef, 'receipt')}
                className="px-3 py-1.5 rounded-lg bg-white border border-emerald-200 text-emerald-700 hover:bg-emerald-50 text-xs font-bold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
              >
                {copiedKey === 'receipt' ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === 'receipt' ? 'Đã chép' : 'Sao chép'}
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 pt-1">
              <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100">
                <p className="text-xs text-gray-500 mb-1">Phương thức thanh toán</p>
                <p className="text-sm font-bold text-gray-900">{resolvedReceipt.paymentMethod}</p>
              </div>
              <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100">
                <p className="text-xs text-gray-500 mb-1 flex items-center gap-1">
                  <Clock size={12} /> Thời gian xác nhận
                </p>
                <p className="text-sm font-bold text-gray-900">{resolvedReceipt.paymentDate}</p>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <Link
              href={`/patient/payments/invoices/details?id=${resolvedReceipt.invoiceCode}`}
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

  // Màn hình quét QR chuyển khoản (Bước 1B -> Gửi lễ tân xác nhận)
  if (showQR) {
    return (
      <div className="w-full max-w-2xl mx-auto space-y-6">
        <div className="p-6 md:p-8 flex-1 flex flex-col animate-in slide-in-from-right-8 bg-gray-50/50 rounded-2xl border border-gray-200">
          <div className="flex items-center gap-4 mb-6 pb-6 border-b border-gray-200">
            <button
              type="button"
              onClick={() => setShowQR(false)}
              className="p-2 bg-white border border-gray-200 hover:bg-gray-50 rounded-full text-gray-600 transition cursor-pointer"
            >
              <ArrowLeft size={20} />
            </button>
            <div>
              <h2 className="text-2xl font-black text-gray-900">Chuyển khoản ngân hàng</h2>
              <p className="text-gray-500 text-sm mt-1">
                Quét mã QR hoặc chuyển khoản đúng nội dung, sau đó gửi yêu cầu để lễ tân đối chiếu và xác nhận tại quầy.
              </p>
            </div>
          </div>

          <div className="bg-white p-6 md:p-8 rounded-2xl shadow-sm border border-gray-100 flex flex-col items-center max-w-lg mx-auto w-full">
            <div className="bg-[#2563EB] text-white w-full py-4 rounded-t-xl text-center font-bold text-lg mb-6 shadow-md">
              MB Bank — PHONG KHAM DA KHOA MEDICARE
            </div>

            <div className="p-4 bg-white border-2 border-dashed border-[#2563EB] rounded-2xl shadow-sm mb-6 flex justify-center">
              <QRCode
                value={`${typeof window !== 'undefined' ? window.location.origin : ''}/mock-payment?code=${activeInvoice.id}&amount=${activeInvoice.finalRaw}`}
                size={200}
                level="M"
              />
            </div>

            <div className="w-full space-y-3.5 text-sm mb-6 bg-gray-50 p-5 rounded-xl border border-gray-200">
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
                <strong className="text-gray-900 bg-yellow-100 px-2.5 py-1 rounded">{activeInvoice.id}</strong>
              </div>
            </div>

            <div className="w-full bg-amber-50 border border-amber-200 rounded-xl p-3.5 mb-5 text-xs text-amber-800 flex items-start gap-2.5">
              <Info size={16} className="text-amber-600 shrink-0 mt-0.5" />
              <span>
                Sau khi chuyển khoản (hoặc quét mã QR), vui lòng bấm nút bên dưới và <strong>đến quầy lễ tân</strong> để nhân viên đối chiếu giao dịch và xác nhận hoàn tất hóa đơn.
              </span>
            </div>

            <button
              type="button"
              disabled={isProcessing}
              onClick={() => handleRequestReceptionistConfirmation(activeInvoice.rawId, 'BANK')}
              className="w-full bg-[#2563EB] hover:bg-blue-700 text-white py-4 rounded-xl font-bold text-base shadow-lg shadow-blue-200 transition-all flex justify-center items-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {isProcessing ? <Loader2 size={20} className="animate-spin" /> : <Building2 size={20} />}
              Tôi đã chuyển khoản — Gửi lễ tân xác nhận
            </button>

            <p className="text-xs text-gray-400 mt-4 text-center">
              Nếu bạn quét mã QR bằng điện thoại để báo chuyển khoản, màn hình này sẽ tự động chuyển sang bước chờ lễ tân xác nhận.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Bước 2: Đã gửi yêu cầu -> Yêu cầu bệnh nhân đến quầy lễ tân để lễ tân xác nhận
  if (effectiveAwaitingInfo) {
    const isBankMethod = effectiveAwaitingInfo.paymentMethod
      .toLowerCase()
      .includes('chuyển khoản');

    return (
      <div className="w-full max-w-2xl mx-auto space-y-6 animate-in fade-in zoom-in-95 duration-300">
        <div>
          <h1 className="text-2xl font-black text-gray-900">Xác nhận thanh toán tại quầy lễ tân</h1>
          <Link
            href={`/patient/payments/invoices/details?id=${activeInvoice.id}`}
            className="inline-flex items-center gap-1 text-[#2563EB] text-sm font-bold mt-3 hover:underline"
          >
            <ChevronLeft size={16} /> Quay lại chi tiết hóa đơn
          </Link>
        </div>

        <div className="bg-white p-6 md:p-8 rounded-2xl shadow-sm border border-blue-200">
          <div className="text-center pb-6 mb-6 border-b border-gray-100">
            <div className="w-20 h-20 bg-blue-100 text-[#2563EB] rounded-full flex items-center justify-center mx-auto mb-4 shadow-sm relative">
              <Building2 size={38} />
              <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-amber-400 border-2 border-white animate-pulse" />
            </div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 text-[#2563EB] border border-blue-200 text-xs font-bold mb-3">
              <Loader2 size={13} className="animate-spin" /> Đang chờ lễ tân xác nhận
            </span>
            <h2 className="text-2xl font-black text-gray-900">
              Vui lòng đến quầy lễ tân để xác nhận thanh toán
            </h2>
            <p className="text-sm text-gray-600 mt-2 max-w-lg mx-auto leading-relaxed">
              Thông báo đã được gửi trực tiếp tới <strong>quầy lễ tân</strong>. Vui lòng di chuyển tới quầy và cung cấp mã hóa đơn bên dưới để nhân viên đối chiếu{' '}
              {isBankMethod ? 'giao dịch chuyển khoản' : 'thanh toán tại quầy'} và xác nhận hoàn tất.
            </p>
            <p className="font-black text-3xl text-[#2563EB] mt-4">
              {effectiveAwaitingInfo.finalAmount.toLocaleString('vi-VN')}{' '}
              <span className="text-2xl">₫</span>
            </p>
          </div>

          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-6 flex items-start gap-3 text-amber-900 text-sm">
            <AlertTriangle size={20} className="text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold text-amber-800">
                Hóa đơn chưa hoàn tất cho đến khi lễ tân xác nhận!
              </p>
              <p className="text-xs text-amber-800/90 leading-relaxed">
                Hệ thống sẽ <strong>tự động cập nhật sang màn hình biên lai thành công</strong> ngay khi lễ tân xác nhận đã nhận đủ tiền tại quầy. Vui lòng không rời khỏi phòng khám trước khi nhận được xác nhận.
              </p>
            </div>
          </div>

          <div className="space-y-3 mb-6">
            <div className="flex items-center justify-between gap-3 p-4 rounded-xl bg-blue-50/70 border border-blue-100">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-white text-[#2563EB] flex items-center justify-center border border-blue-100 shrink-0">
                  <FileText size={20} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                    Mã hóa đơn đưa cho lễ tân
                  </p>
                  <p className="font-black text-gray-900 text-lg truncate">
                    {effectiveAwaitingInfo.invoiceCode}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(effectiveAwaitingInfo.invoiceCode, 'invoice')}
                className="px-3 py-1.5 rounded-lg bg-white border border-blue-200 text-[#2563EB] hover:bg-blue-50 text-xs font-bold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
              >
                {copiedKey === 'invoice' ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === 'invoice' ? 'Đã chép' : 'Sao chép'}
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100">
                <p className="text-xs text-gray-500 mb-1">Hình thức đã đăng ký</p>
                <p className="text-sm font-bold text-gray-900">
                  {effectiveAwaitingInfo.paymentMethod}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100">
                <p className="text-xs text-gray-500 mb-1 flex items-center gap-1">
                  <Clock size={12} /> Thời gian gửi yêu cầu
                </p>
                <p className="text-sm font-bold text-gray-900">
                  {effectiveAwaitingInfo.requestedAt}
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <button
              type="button"
              onClick={handleManualCheckStatus}
              disabled={isCheckingStatus}
              className="w-full py-3.5 px-5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-bold text-sm shadow-md shadow-blue-200 transition flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw size={16} className={isCheckingStatus ? 'animate-spin' : ''} />
              {isCheckingStatus ? 'Đang kiểm tra...' : 'Kiểm tra trạng thái xác nhận từ lễ tân'}
            </button>

            {lastCheckedText && (
              <p className="text-center text-xs text-gray-500">{lastCheckedText}</p>
            )}

            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              {isBankMethod && (
                <button
                  type="button"
                  onClick={() => setShowQR(true)}
                  className="flex-1 py-3 px-4 rounded-xl border border-blue-200 bg-blue-50/60 text-[#2563EB] font-bold text-xs sm:text-sm hover:bg-blue-100/60 transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <QrCode size={16} /> Xem lại mã QR chuyển khoản
                </button>
              )}
              <Link
                href="/patient/payments/invoices/pending"
                className="flex-1 text-center py-3 px-4 rounded-xl border border-gray-200 text-gray-700 font-bold text-xs sm:text-sm hover:bg-gray-50 transition"
              >
                Về danh sách hóa đơn chờ
              </Link>
            </div>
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
        <Link
          href={`/patient/payments/invoices/details?id=${activeInvoice.id}`}
          className="inline-flex items-center gap-1 text-[#2563EB] text-sm font-bold mt-4 hover:underline"
        >
          <ChevronLeft size={16} /> Quay lại chi tiết hóa đơn
        </Link>
      </div>

      {rejectedMessage && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-start gap-3 text-red-800 animate-in fade-in duration-300">
          <AlertTriangle size={20} className="text-red-600 shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-bold text-red-700">Yêu cầu xác nhận thanh toán trước đó chưa được duyệt</p>
            <p className="text-xs text-red-700/90 mt-1 leading-relaxed">{rejectedMessage}</p>
          </div>
        </div>
      )}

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
          <p className="font-black text-4xl xl:text-5xl text-[#2563EB]">
            {activeInvoice.final} <span className="text-3xl">₫</span>
          </p>
          <p className="text-sm text-gray-500 mt-2">
            Mã hóa đơn: <strong className="text-gray-900">{activeInvoice.id}</strong> • Hạn thanh toán:{' '}
            <strong className={isOverdue ? 'text-red-600' : 'text-orange-600'}>{activeInvoice.dueDate}</strong>
          </p>
        </div>

        <h3 className="font-bold text-gray-900 mb-4 text-lg">Chọn phương thức thanh toán</h3>

        <div className="space-y-4 mb-6">
          <label
            className={`flex gap-4 p-5 rounded-xl border-2 cursor-pointer transition-all ${paymentMethod === 'BANK'
              ? 'border-[#2563EB] bg-blue-50/50 shadow-sm ring-2 ring-blue-500/20 transform scale-[1.01]'
              : 'border-gray-100 hover:border-blue-300'
              }`}
          >
            <div className="pt-0.5">
              <input
                type="radio"
                name="paymentMethod"
                className="w-4 h-4 text-[#2563EB] mt-1"
                checked={paymentMethod === 'BANK'}
                onChange={() => setPaymentMethod('BANK')}
              />
            </div>
            <div className="flex-1">
              <p className="font-bold text-gray-900 text-base">Chuyển khoản ngân hàng</p>
              <p className="text-sm text-gray-500 mt-1">
                Chuyển khoản qua số tài khoản phòng khám, sau đó đến quầy lễ tân đối chiếu và xác nhận
              </p>
            </div>
            <div className="flex items-center text-[#2563EB]">
              <Landmark size={32} />
            </div>
          </label>

          <label
            className={`flex gap-4 p-5 rounded-xl border-2 cursor-pointer transition-all ${paymentMethod === 'COUNTER'
              ? 'border-[#2563EB] bg-blue-50/50 shadow-sm ring-2 ring-blue-500/20 transform scale-[1.01]'
              : 'border-gray-100 hover:border-blue-300'
              }`}
          >
            <div className="pt-0.5">
              <input
                type="radio"
                name="paymentMethod"
                className="w-4 h-4 text-[#2563EB] mt-1"
                checked={paymentMethod === 'COUNTER'}
                onChange={() => setPaymentMethod('COUNTER')}
              />
            </div>
            <div className="flex-1">
              <p className="font-bold text-gray-900 text-base">Thanh toán tại quầy</p>
              <p className="text-sm text-gray-500 mt-1">
                Giao dịch trực tiếp bằng tiền mặt hoặc quẹt thẻ tại quầy lễ tân để được xác nhận ngay
              </p>
            </div>
            <div className="flex items-center text-gray-400">
              <Users size={32} />
            </div>
          </label>
        </div>

        <button
          type="button"
          disabled={isProcessing}
          onClick={() => handlePrimaryCheckoutClick(activeInvoice.rawId)}
          className="w-full bg-[#2563EB] hover:bg-blue-700 text-white py-4 rounded-xl font-bold text-lg shadow-lg shadow-blue-200 transition-all flex justify-center items-center gap-2 disabled:opacity-50 cursor-pointer"
        >
          {isProcessing ? <Loader2 size={20} className="animate-spin" /> : <Lock size={20} />}
          {paymentMethod === 'BANK'
            ? `Tiếp tục chuyển khoản ${activeInvoice.final} ₫`
            : `Gửi yêu cầu & Đến quầy xác nhận (${activeInvoice.final} ₫)`}
        </button>

        <div className="mt-5 flex items-center justify-center gap-2 text-xs text-gray-500 text-center">
          <ShieldCheck size={16} className="text-green-600" /> Toàn bộ giao dịch và thông tin thanh toán được đối chiếu minh bạch tại quầy lễ tân.
        </div>
      </div>
    </div>
  );
}

export default function InvoicePaymentPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center">
          <Loader2 className="w-10 h-10 text-[#2563EB] animate-spin" />
        </div>
      }
    >
      <InvoicePaymentContent />
    </Suspense>
  );
}
