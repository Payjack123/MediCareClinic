'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft, User, Phone, CreditCard, Banknote, QrCode, ShieldPlus,
  Receipt, CheckCircle2, Printer, AlertCircle, FileText, ArrowRight,
  Wallet, Loader2, AlertTriangle, Clock, BellRing, XCircle
} from 'lucide-react';
import {
  getInvoiceForFeeByIdOrCode,
  payInvoice,
  rejectPaymentConfirmation,
} from '../actions';
import PatientAvatar from '@/components/PatientAvatar';
import { notifyNotificationsUpdated } from '@/lib/notifications-client';

interface FeeDetailData {
  id: number;
  invoiceCode: string;
  status: string;
  isAwaitingConfirmation: boolean;
  requestedPaymentMethod: string | null;
  requestedAt: string | null;
  isOverdue: boolean;
  date: string;
  dueDate: string;
  dueDateTime: string;
  isPaid: boolean;
  paymentRef: string | null;
  paymentMethod: string | null;
  patient: {
    id: string;
    name: string;
    phone: string;
    insurance: boolean;
    bhytCode: string | null;
  };
  items: Array<{
    id: number;
    name: string;
    price: number;
    quantity: number;
    total: number;
  }>;
  totalAmount: number;
  insuranceAmount: number;
  finalAmount: number;
}

export default function FeeDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const idOrCode = params?.id || '';

  const [invoiceData, setInvoiceData] = useState<FeeDetailData | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState('');

  const [paymentMethod, setPaymentMethod] = useState<string>('cash');
  const [isProcessing, setIsProcessing] = useState(false);
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [isRejecting, setIsRejecting] = useState(false);
  const [rejectNotice, setRejectNotice] = useState('');
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [successInvoiceCode, setSuccessInvoiceCode] = useState('');
  const [successReceiptCode, setSuccessReceiptCode] = useState('');

  useEffect(() => {
    let active = true;
    const loadDetail = async () => {
      if (!idOrCode) {
        if (active) {
          setErrorMessage('Thiếu mã hóa đơn.');
          setLoadedKey('');
        }
        return;
      }
      try {
        const res = await getInvoiceForFeeByIdOrCode(idOrCode);
        if (!active) return;
        if (res.success && res.data) {
          setInvoiceData(res.data);
          setErrorMessage('');
          if (res.data.requestedPaymentMethod?.toLowerCase().includes('chuyển khoản')) {
            setPaymentMethod('transfer');
          } else {
            setPaymentMethod('cash');
          }
          if (res.data.isPaid) {
            setPaymentSuccess(true);
            setSuccessInvoiceCode(res.data.invoiceCode);
            setSuccessReceiptCode(res.data.paymentRef || '');
          }
        } else {
          setErrorMessage(res.message || 'Không tìm thấy hóa đơn.');
        }
      } catch {
        if (active) setErrorMessage('Có lỗi xảy ra khi tải thông tin hóa đơn.');
      } finally {
        if (active) setLoadedKey(idOrCode);
      }
    };

    loadDetail();

    return () => {
      active = false;
    };
  }, [idOrCode]);

  const isLoading = loadedKey !== idOrCode;

  const handlePayment = async () => {
    if (!invoiceData) return;

    setIsProcessing(true);
    setErrorMessage('');

    try {
      const res = await payInvoice(invoiceData.id, paymentMethod);
      if (res.success) {
        notifyNotificationsUpdated();
        setPaymentSuccess(true);
        setSuccessInvoiceCode(res.invoiceCode || invoiceData.invoiceCode);
        setSuccessReceiptCode(res.paymentRef || '');
      } else {
        setErrorMessage(res.message || 'Thanh toán thất bại');
      }
    } catch {
      setErrorMessage('Có lỗi xảy ra khi thanh toán.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRejectConfirmation = async () => {
    if (!invoiceData || isRejecting) return;

    setIsRejecting(true);
    setErrorMessage('');
    setRejectNotice('');

    try {
      const res = await rejectPaymentConfirmation(invoiceData.id, rejectReason);
      if (res.success) {
        notifyNotificationsUpdated();
        setInvoiceData((prev) =>
          prev
            ? {
                ...prev,
                status: res.status || 'Chờ thanh toán',
                isAwaitingConfirmation: false,
                requestedPaymentMethod: null,
                requestedAt: null,
              }
            : prev
        );
        setShowRejectBox(false);
        setRejectReason('');
        setRejectNotice(res.message || 'Đã hủy yêu cầu chờ xác nhận thanh toán.');
      } else {
        setErrorMessage(res.message || 'Không thể từ chối xác nhận lúc này.');
      }
    } catch {
      setErrorMessage('Có lỗi xảy ra khi từ chối xác nhận.');
    } finally {
      setIsRejecting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="max-w-6xl mx-auto py-20 flex flex-col items-center justify-center gap-3 text-gray-500">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
        <p className="text-sm font-medium">Đang tải thông tin thu phí...</p>
      </div>
    );
  }

  if (!invoiceData) {
    return (
      <div className="max-w-3xl mx-auto py-16">
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-10 text-center space-y-4">
          <AlertCircle className="h-12 w-12 text-red-400 mx-auto" />
          <h2 className="text-xl font-bold text-gray-900">Không tìm thấy hóa đơn</h2>
          <p className="text-sm text-gray-500">{errorMessage || 'Hóa đơn không tồn tại hoặc đã bị xóa.'}</p>
          <div className="pt-2">
            <Link
              href="/receptionist/fee"
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-semibold transition"
            >
              <ArrowLeft className="h-4 w-4" />
              Quay lại danh sách thu phí
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header & Back link */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <Link
            href="/receptionist/fee"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-600 hover:text-blue-700 mb-2"
          >
            <ArrowLeft className="h-4 w-4" />
            Quay lại danh sách chờ thu phí
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-gray-900">
              Thu Phí Hóa Đơn #{invoiceData.invoiceCode}
            </h1>
            {!paymentSuccess && (
              invoiceData.isAwaitingConfirmation ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200">
                  <BellRing className="h-3.5 w-3.5" /> Chờ lễ tân xác nhận
                </span>
              ) : invoiceData.isOverdue ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-red-50 text-red-700 border border-red-200">
                  <AlertTriangle className="h-3.5 w-3.5" /> Quá hạn
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                  <Clock className="h-3.5 w-3.5" /> Chờ thanh toán
                </span>
              )
            )}
          </div>
          <p className="text-gray-500 text-sm mt-1">
            Kiểm tra chi tiết dịch vụ, xác nhận thanh toán và in biên lai cho bệnh nhân
          </p>
        </div>
      </div>

      {!paymentSuccess && invoiceData.isAwaitingConfirmation && (
        <div className="bg-blue-50 border-2 border-blue-200 text-blue-900 px-5 py-4 rounded-2xl text-sm flex items-start gap-3.5 shadow-xs">
          <div className="p-2.5 bg-blue-600 text-white rounded-xl shrink-0">
            <BellRing className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <p className="font-bold text-blue-900 text-base">
              {invoiceData.requestedPaymentMethod?.toLowerCase().includes('chuyển khoản')
                ? 'Bệnh nhân báo muốn chuyển tiền — Vui lòng đối chiếu tài khoản trước khi xác nhận!'
                : 'Bệnh nhân đăng ký thanh toán tại quầy — Vui lòng đối chiếu đã nhận đủ tiền!'}
            </p>
            <p className="text-xs md:text-sm text-blue-800/90 leading-relaxed">
              Hình thức khách chọn:{' '}
              <strong>
                {invoiceData.requestedPaymentMethod?.toLowerCase().includes('chuyển khoản')
                  ? 'Chuyển khoản ngân hàng'
                  : 'Thanh toán tại quầy (Tiền mặt / Thẻ)'}
              </strong>
              {invoiceData.requestedAt ? ` • Gửi lúc: ${invoiceData.requestedAt}` : ''}. Không bấm{' '}
              <strong>Xác Nhận Đã Thu Tiền</strong> nếu khách chưa đến quầy hoặc tiền chưa về tài khoản phòng khám.
            </p>
          </div>
        </div>
      )}

      {rejectNotice && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-xl text-sm flex items-center gap-2 font-medium">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>{rejectNotice}</span>
        </div>
      )}

      {!paymentSuccess && invoiceData.isOverdue && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-5 py-4 rounded-2xl text-sm flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-red-700">Thông báo: Hóa đơn đã quá hạn thanh toán!</p>
            <p className="text-xs text-red-700/90 mt-0.5">
              Hóa đơn #{invoiceData.invoiceCode} tạo ngày {invoiceData.date}, hạn cuối {invoiceData.dueDateTime || invoiceData.dueDate} (tối đa 3 ngày).
            </p>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {!paymentSuccess ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
          {/* Left Column: Patient & Invoice Details */}
          <div className="lg:col-span-2 space-y-6">
            {/* Patient Info */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="border-b border-gray-100 px-6 py-4 bg-gray-50/50">
                <h3 className="font-bold text-gray-800 flex items-center gap-2">
                  <User className="text-blue-600 h-5 w-5" />
                  Thông Tin Bệnh Nhân
                </h3>
              </div>
              <div className="p-6 flex flex-wrap items-center gap-x-10 gap-y-4">
                <div className="flex items-center gap-3">
                  <PatientAvatar fullName={invoiceData.patient.name} size="sm" />
                  <div>
                    <p className="text-sm text-gray-500 mb-1">Họ và tên</p>
                    <p className="font-semibold text-gray-900 text-lg">{invoiceData.patient.name}</p>
                  </div>
                </div>
                <div>
                  <p className="text-sm text-gray-500 mb-1">Mã bệnh nhân</p>
                  <div className="flex items-center gap-1.5">
                    <FileText className="h-4 w-4 text-gray-400" />
                    <p className="font-medium text-gray-900">{invoiceData.patient.id}</p>
                  </div>
                </div>
                <div>
                  <p className="text-sm text-gray-500 mb-1">Số điện thoại</p>
                  <div className="flex items-center gap-1.5">
                    <Phone className="h-4 w-4 text-gray-400" />
                    <p className="font-medium text-gray-900">{invoiceData.patient.phone}</p>
                  </div>
                </div>
                {invoiceData.patient.insurance && (
                  <div>
                    <p className="text-sm text-gray-500 mb-1">Mã BHYT</p>
                    <div className="flex items-center gap-1.5">
                      <ShieldPlus className="h-4 w-4 text-green-500" />
                      <p className="font-medium text-green-700">{invoiceData.patient.bhytCode}</p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Invoice Details */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="border-b border-gray-100 px-6 py-4 bg-gray-50/50 flex justify-between items-center">
                <h3 className="font-bold text-gray-800 flex items-center gap-2">
                  <Receipt className="text-blue-600 h-5 w-5" />
                  Chi Tiết Hóa Đơn
                </h3>
                <span className="text-sm font-medium bg-blue-100 text-blue-700 px-2.5 py-1 rounded-md">
                  #{invoiceData.invoiceCode}
                </span>
              </div>
              <div className="p-0">
                <table className="w-full">
                  <thead className="bg-gray-50/50 text-xs uppercase text-gray-500">
                    <tr>
                      <th className="px-6 py-3 text-left font-medium">Khoản thu</th>
                      <th className="px-6 py-3 text-center font-medium">Số lượng</th>
                      <th className="px-6 py-3 text-right font-medium">Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {invoiceData.items.map((item) => (
                      <tr key={item.id} className="hover:bg-gray-50/50 transition-colors">
                        <td className="px-6 py-4 text-gray-800">{item.name}</td>
                        <td className="px-6 py-4 text-center text-gray-600">{item.quantity}</td>
                        <td className="px-6 py-4 text-right font-medium text-gray-900">
                          {item.total.toLocaleString('vi-VN')} đ
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Payment Method Selection */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="border-b border-gray-100 px-6 py-4 bg-gray-50/50">
                <h3 className="font-bold text-gray-800 flex items-center gap-2">
                  <Wallet className="text-blue-600 h-5 w-5" />
                  Phương Thức Thanh Toán
                </h3>
              </div>
              <div className="p-6 grid grid-cols-2 sm:grid-cols-4 gap-4">
                <button
                  type="button"
                  onClick={() => setPaymentMethod('cash')}
                  className={`flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-all cursor-pointer ${
                    paymentMethod === 'cash'
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-gray-100 hover:border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <Banknote className="h-8 w-8 mb-2" />
                  <span className="font-medium text-sm">Tiền mặt</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('transfer')}
                  className={`flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-all cursor-pointer ${
                    paymentMethod === 'transfer'
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-gray-100 hover:border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <ArrowRight className="h-8 w-8 mb-2" />
                  <span className="font-medium text-sm">Chuyển khoản</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('qr')}
                  className={`flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-all cursor-pointer ${
                    paymentMethod === 'qr'
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-gray-100 hover:border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <QrCode className="h-8 w-8 mb-2" />
                  <span className="font-medium text-sm">Quét QR</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('card')}
                  className={`flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-all cursor-pointer ${
                    paymentMethod === 'card'
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-gray-100 hover:border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <CreditCard className="h-8 w-8 mb-2" />
                  <span className="font-medium text-sm">Thẻ POS</span>
                </button>
              </div>
            </div>
          </div>

          {/* Right Column: Total & Actions */}
          <div className="space-y-6">
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden sticky top-28">
              <div className="border-b border-gray-100 px-6 py-4 bg-gray-50/50">
                <h3 className="font-bold text-gray-800">Tổng Thanh Toán</h3>
              </div>
              <div className="p-6 space-y-4">
                <div className="flex justify-between items-center text-gray-600">
                  <span>Tổng tiền dịch vụ:</span>
                  <span className="font-medium text-gray-900">{invoiceData.totalAmount.toLocaleString('vi-VN')} đ</span>
                </div>

                {invoiceData.insuranceAmount > 0 && (
                  <div className="flex justify-between items-center text-green-600">
                    <span className="flex items-center gap-1.5">
                      <ShieldPlus className="h-4 w-4" />
                      BHYT chi trả:
                    </span>
                    <span className="font-medium">- {invoiceData.insuranceAmount.toLocaleString('vi-VN')} đ</span>
                  </div>
                )}

                <div className="pt-4 border-t border-gray-200 border-dashed">
                  <div className="flex justify-between items-end">
                    <span className="text-gray-900 font-medium">Khách phải trả:</span>
                    <span className="text-2xl font-bold text-blue-600">
                      {invoiceData.finalAmount.toLocaleString('vi-VN')} đ
                    </span>
                  </div>
                </div>

                <div className="pt-6 space-y-3">
                  <button
                    type="button"
                    onClick={handlePayment}
                    disabled={isProcessing || isRejecting}
                    className="w-full py-4 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-xl font-bold text-lg shadow-lg shadow-blue-200 transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {isProcessing ? (
                      <>
                        <span className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                        Đang xử lý...
                      </>
                    ) : (
                      'Xác Nhận Đã Thu Tiền'
                    )}
                  </button>

                  {invoiceData.isAwaitingConfirmation && !showRejectBox && (
                    <button
                      type="button"
                      onClick={() => setShowRejectBox(true)}
                      disabled={isProcessing || isRejecting}
                      className="w-full py-3 bg-white hover:bg-red-50 text-red-600 border border-red-200 rounded-xl font-semibold text-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <XCircle className="h-4 w-4" />
                      Chưa nhận được tiền (Từ chối xác nhận)
                    </button>
                  )}

                  {invoiceData.isAwaitingConfirmation && showRejectBox && (
                    <div className="p-4 rounded-xl bg-red-50/70 border border-red-200 space-y-3">
                      <p className="text-xs font-bold text-red-800">
                        Từ chối yêu cầu xác nhận thanh toán này?
                      </p>
                      <p className="text-xs text-red-700/90">
                        Hóa đơn sẽ quay lại trạng thái chưa thanh toán và hệ thống sẽ gửi thông báo nhắc bệnh nhân.
                      </p>
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Lý do (vd: Chưa nhận được chuyển khoản / Khách chưa đến quầy)"
                        className="w-full px-3 py-2 text-xs bg-white border border-red-200 rounded-lg outline-none focus:ring-2 focus:ring-red-300 text-gray-800"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleRejectConfirmation}
                          disabled={isRejecting}
                          className="flex-1 py-2 px-3 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold transition cursor-pointer"
                        >
                          {isRejecting ? 'Đang xử lý...' : 'Xác nhận từ chối'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowRejectBox(false);
                            setRejectReason('');
                          }}
                          disabled={isRejecting}
                          className="px-3 py-2 bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 rounded-lg text-xs font-semibold transition cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    </div>
                  )}

                  <p className="text-center text-xs text-gray-400">
                    Lưu ý: Chỉ xác nhận sau khi đã nhận đủ tiền mặt/thẻ hoặc thấy tiền về tài khoản phòng khám.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Payment Success State */
        <div className="bg-white rounded-2xl shadow-sm border border-green-100 p-8 text-center animate-in zoom-in-95 duration-300">
          <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
            <CheckCircle2 className="h-10 w-10 text-green-600" />
          </div>
          <h2 className="text-2xl font-bold text-gray-900 mb-2">Thanh Toán Thành Công!</h2>
          <p className="text-gray-500 mb-4">
            Hóa đơn <span className="font-semibold text-gray-900">#{successInvoiceCode}</span> của bệnh nhân{' '}
            <span className="font-semibold text-gray-900">{invoiceData?.patient?.name}</span> đã được ghi nhận thanh toán.
          </p>
          {successReceiptCode && (
            <p className="text-sm text-emerald-700 font-semibold bg-emerald-50 border border-emerald-200 inline-block px-4 py-1.5 rounded-full mb-6">
              Mã biên lai: {successReceiptCode}
            </p>
          )}

          <div className="flex justify-center gap-4">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-6 py-2.5 bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 font-medium rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Printer className="h-5 w-5 text-gray-500" />
              In biên lai
            </button>
            <button
              type="button"
              onClick={() => router.push('/receptionist/fee')}
              className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl transition-colors cursor-pointer"
            >
              Quay lại danh sách thu phí
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
