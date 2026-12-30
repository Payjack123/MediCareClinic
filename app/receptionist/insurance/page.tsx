'use client';

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import {
  Search, User, ShieldPlus, AlertCircle, CheckCircle2,
  FileText, Calendar, ArrowRight, ShieldCheck, Clock, Receipt, Loader2, RefreshCw
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import PatientAvatar from '@/components/PatientAvatar';
import { getInsuranceBenefit, INSURANCE_PARTICIPANT_GROUPS } from '@/lib/insurance-benefits';
import { notifyNotificationsUpdated } from '@/lib/notifications-client';
import {
  applyVerifiedInsuranceToInvoice,
  getInsuranceVerificationQueue,
  searchPatientInsurance,
  verifyPatientInsuranceByReceptionist,
} from './actions';

function InsurancePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQuery = (searchParams.get('q') || '').trim();
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [isSearching, setIsSearching] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const [queueList, setQueueList] = useState<any[]>([]);
  const [isLoadingQueue, setIsLoadingQueue] = useState(true);

  const [patientData, setPatientData] = useState<any>(null);
  const [cardInput, setCardInput] = useState('');
  const [placeInput, setPlaceInput] = useState('');
  const [groupInput, setGroupInput] = useState('');

  const [isVerifying, setIsVerifying] = useState(false);
  const [isApplyingInvoice, setIsApplyingInvoice] = useState(false);

  const policyDate = new Date().toISOString().slice(0, 10);

  const loadQueue = useCallback(async () => {
    setIsLoadingQueue(true);
    const res = await getInsuranceVerificationQueue();
    if (res.success) {
      setQueueList(res.data || []);
    }
    setIsLoadingQueue(false);
  }, []);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const loadPatientByQuery = useCallback(async (query: string) => {
    if (!query.trim()) return;
    setIsSearching(true);
    setErrorMessage('');
    try {
      const res = await searchPatientInsurance(query);
      if (res.success && res.data) {
        setPatientData(res.data);
        setCardInput(res.data.bhyt?.code || '');
        setPlaceInput(res.data.bhyt?.registrationPlace || '');
        setGroupInput(res.data.bhyt?.groupCode || '');
      } else {
        setErrorMessage(res.message || 'Không tìm thấy bệnh nhân');
        setPatientData(null);
      }
    } catch {
      setErrorMessage('Có lỗi xảy ra khi tìm kiếm.');
      setPatientData(null);
    } finally {
      setIsSearching(false);
    }
  }, []);

  useEffect(() => {
    if (!initialQuery) return;
    setSearchQuery(initialQuery);
    loadPatientByQuery(initialQuery);
  }, [initialQuery, loadPatientByQuery]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await loadPatientByQuery(searchQuery);
  };

  const handleVerifyCard = async () => {
    if (!patientData) return;
    if (!cardInput.trim()) {
      toast.error('Vui lòng nhập mã thẻ BHYT để xác minh.');
      return;
    }

    setIsVerifying(true);
    setErrorMessage('');
    try {
      const res = await verifyPatientInsuranceByReceptionist({
        patientId: patientData.patient.id,
        bhytCode: cardInput,
        registrationPlace: placeInput,
        groupCode: groupInput,
      });

      if (res.success && res.data) {
        toast.success(res.message || 'Đã xác minh thẻ BHYT thành công!');
        notifyNotificationsUpdated();
        await Promise.all([
          loadPatientByQuery(patientData.patient.patientCode || patientData.patient.phone || cardInput),
          loadQueue(),
        ]);
      } else {
        toast.error(res.message || 'Không thể xác minh thẻ BHYT.');
        setErrorMessage(res.message || 'Không thể xác minh thẻ BHYT.');
      }
    } finally {
      setIsVerifying(false);
    }
  };

  const handleApplyToInvoice = async () => {
    if (!patientData?.invoice) return;
    if (
      !window.confirm(
        `Xác nhận áp dụng BHYT đã xác minh (${patientData.bhyt.coveragePercent}%) cho hóa đơn #${patientData.invoice.invoiceCode}?`
      )
    ) {
      return;
    }

    setIsApplyingInvoice(true);
    setErrorMessage('');
    try {
      const res = await applyVerifiedInsuranceToInvoice({
        patientId: patientData.patient.id,
        invoiceId: patientData.invoice.id,
      });
      if (res.success && res.data) {
        toast.success(res.message || 'Đã áp dụng BHYT vào hóa đơn!');
        setPatientData((prev: any) =>
          prev
            ? {
                ...prev,
                invoice: {
                  ...prev.invoice,
                  insuranceAmount: res.data!.insuranceAmount,
                  finalAmount: res.data!.finalAmount,
                  appliedCoveragePercent: res.data!.coveragePercent,
                  bhytSource: 'RECEPTIONIST_OVERRIDE',
                },
              }
            : prev
        );
      } else {
        toast.error(res.message || 'Không thể áp dụng BHYT.');
        setErrorMessage(res.message || 'Không thể áp dụng BHYT.');
      }
    } finally {
      setIsApplyingInvoice(false);
    }
  };

  const handleGoToFee = () => {
    if (patientData?.invoice?.invoiceCode) {
      router.push(`/receptionist/fee/${encodeURIComponent(patientData.invoice.invoiceCode)}`);
    } else {
      router.push('/receptionist/fee');
    }
  };

  const selectedBenefit = getInsuranceBenefit(groupInput, policyDate);
  const previewCoverage = cardInput.trim() ? (selectedBenefit?.coveragePercent ?? 80) : 0;
  const pendingCount = queueList.filter((item) => item.verificationStatus === 'PENDING').length;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Quản Lý & Xác Minh Bảo Hiểm Y Tế</h1>
          <p className="text-gray-500 mt-1">
            Đối chiếu thẻ BHYT tại quầy để xác minh trước khi áp dụng giảm trừ, hoặc áp dụng bổ sung cho hóa đơn chờ thanh toán
          </p>
        </div>
      </div>

      {/* Search Section */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
        <form onSubmit={handleSearch} className="flex flex-col gap-2">
          <div className="flex gap-4">
            <div className="relative flex-1">
              <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                <Search className="h-5 w-5 text-gray-400" />
              </div>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="block w-full pl-12 pr-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-gray-50 transition-all text-gray-900"
                placeholder="Nhập tên, mã BN, số điện thoại hoặc mã thẻ BHYT..."
              />
            </div>
            <button
              type="submit"
              disabled={isSearching || !searchQuery.trim()}
              className="px-8 py-3 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-medium rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
            >
              {isSearching ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Tìm kiếm'}
            </button>
          </div>
          {errorMessage && (
            <p className="text-red-500 text-sm flex items-center gap-1 mt-1">
              <AlertCircle className="h-4 w-4" /> {errorMessage}
            </p>
          )}
        </form>
      </div>

      {/* Selected Patient BHYT Verification Card */}
      {patientData && (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden flex flex-col md:flex-row divide-y md:divide-y-0 md:divide-x divide-gray-100">
            {/* Patient Info */}
            <div className="p-6 md:w-1/3 bg-gray-50/50">
              <h3 className="font-bold text-gray-800 flex items-center gap-2 mb-4">
                <User className="text-blue-600 h-5 w-5" />
                Thông Tin Bệnh Nhân
              </h3>
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <PatientAvatar fullName={patientData.patient.name} size="sm" />
                  <div>
                    <p className="text-xs text-gray-500 mb-0.5">Họ và tên</p>
                    <p className="font-semibold text-gray-900 text-lg">{patientData.patient.name}</p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-xs text-gray-500 mb-0.5">Mã bệnh nhân</p>
                    <p className="font-semibold text-gray-900">{patientData.patient.patientCode}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 mb-0.5">Số điện thoại</p>
                    <p className="font-medium text-gray-900">{patientData.patient.phone}</p>
                  </div>
                  <div className="col-span-2">
                    <p className="text-xs text-gray-500 mb-0.5">Ngày sinh</p>
                    <p className="font-medium text-gray-900 flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-gray-400" />
                      {patientData.patient.dob}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* BHYT Verification Form */}
            <div className="p-6 md:w-2/3 space-y-5">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <h3 className="font-bold text-gray-800 flex items-center gap-2">
                  <ShieldPlus className="text-green-600 h-5 w-5" />
                  Đối Chiếu & Xác Minh Thẻ BHYT
                </h3>
                {patientData.bhyt.verificationStatus === 'VERIFIED' ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700 border border-emerald-200">
                    <CheckCircle2 className="w-4 h-4" /> Đã xác minh
                    {patientData.bhyt.verifiedBy ? ` (${patientData.bhyt.verifiedBy})` : ''}
                  </span>
                ) : patientData.bhyt.verificationStatus === 'PENDING' ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
                    <Clock className="w-4 h-4" /> Chờ lễ tân xác minh
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-gray-100 text-gray-600 border border-gray-200">
                    Chưa khai báo BHYT
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Mã thẻ BHYT</label>
                  <input
                    type="text"
                    value={cardInput}
                    onChange={(e) => setCardInput(e.target.value)}
                    placeholder="Nhập mã thẻ BHYT / số CCCD..."
                    className="w-full px-3.5 py-2.5 border border-gray-200 rounded-xl text-sm font-semibold text-gray-900 bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Nơi đăng ký KCB ban đầu</label>
                  <input
                    type="text"
                    value={placeInput}
                    onChange={(e) => setPlaceInput(e.target.value)}
                    placeholder="VD: Bệnh viện Đa khoa..."
                    className="w-full px-3.5 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Nhóm đối tượng tham gia BHYT</label>
                  <select
                    value={groupInput}
                    onChange={(e) => setGroupInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none"
                  >
                    <option value="">Mức hưởng tiêu chuẩn (80%)</option>
                    {[100, 95, 80].map((percent) => (
                      <optgroup key={percent} label={`Nhóm hưởng ${percent}%`}>
                        {INSURANCE_PARTICIPANT_GROUPS.filter(
                          (g) => getInsuranceBenefit(g.code, policyDate)?.coveragePercent === percent
                        ).map((g) => (
                          <option key={g.code} value={g.code}>
                            {g.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-gray-100">
                <div className="text-sm">
                  <span className="text-gray-500">Mức hưởng sau khi xác minh: </span>
                  <strong className="text-emerald-700 text-base">{previewCoverage}%</strong>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Thẻ sau khi xác minh sẽ tự động áp dụng cho các lượt khám mới khi bác sĩ hoàn tất khám.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleVerifyCard}
                  disabled={isVerifying || !cardInput.trim()}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-300 text-white font-semibold rounded-xl text-sm transition-colors flex items-center gap-2 cursor-pointer"
                >
                  {isVerifying ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                  {patientData.bhyt.verificationStatus === 'VERIFIED'
                    ? 'Cập nhật & Xác minh lại'
                    : 'Xác minh thẻ BHYT'}
                </button>
              </div>
            </div>
          </div>

          {/* Unpaid Completed Invoice Override Section */}
          {patientData.invoice ? (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="border-b border-gray-100 px-6 py-4 bg-gray-50/50 flex flex-wrap justify-between items-center gap-2">
                <h3 className="font-bold text-gray-800 flex items-center gap-2">
                  <FileText className="text-blue-600 h-5 w-5" />
                  Hóa Đơn Đã Chốt Chờ Thanh Toán
                </h3>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium bg-blue-100 text-blue-700 px-2.5 py-1 rounded-md">
                    #{patientData.invoice.invoiceCode}
                  </span>
                  {patientData.invoice.appliedCoveragePercent > 0 ? (
                    <span className="text-xs font-bold bg-emerald-100 text-emerald-700 px-2.5 py-1 rounded-md">
                      Đã áp dụng BHYT {patientData.invoice.appliedCoveragePercent}%
                    </span>
                  ) : (
                    <span className="text-xs font-bold bg-gray-100 text-gray-600 px-2.5 py-1 rounded-md">
                      Chưa áp dụng BHYT
                    </span>
                  )}
                </div>
              </div>

              <div className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-8">
                <div>
                  <table className="w-full text-sm">
                    <thead className="text-gray-500 border-b border-gray-100">
                      <tr>
                        <th className="py-2 text-left font-medium">Khoản thu</th>
                        <th className="py-2 text-right font-medium">Thành tiền</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {patientData.invoice.items.map((item: any) => (
                        <tr key={item.id}>
                          <td className="py-3 text-gray-800">
                            {item.name} <span className="text-gray-400">x{item.quantity}</span>
                          </td>
                          <td className="py-3 text-right font-medium text-gray-900">
                            {item.total.toLocaleString('vi-VN')} đ
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="bg-gray-50 rounded-xl p-6 border border-gray-100 flex flex-col justify-center space-y-4">
                  <div className="flex justify-between items-center text-gray-600">
                    <span>Tổng chi phí:</span>
                    <span className="font-medium text-gray-900">
                      {patientData.invoice.totalAmount.toLocaleString('vi-VN')} đ
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-green-600">
                    <span>Phần BHYT hỗ trợ:</span>
                    <span className="font-medium">
                      - {patientData.invoice.insuranceAmount.toLocaleString('vi-VN')} đ
                    </span>
                  </div>
                  <div className="pt-4 border-t border-gray-200 flex justify-between items-center">
                    <span className="font-bold text-gray-900">Bệnh nhân phải trả:</span>
                    <span className="text-2xl font-bold text-blue-600">
                      {patientData.invoice.finalAmount.toLocaleString('vi-VN')} đ
                    </span>
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 bg-gray-50/70 border-t border-gray-100 flex flex-col sm:flex-row justify-between items-center gap-3">
                <p className="text-xs text-gray-500">
                  Hóa đơn đã chốt được khóa mức BHYT để tránh tự sửa hồi tố. Chỉ Lễ tân mới có quyền áp dụng bổ sung BHYT đã xác minh tại quầy.
                </p>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={handleApplyToInvoice}
                    disabled={isApplyingInvoice || !patientData.bhyt.isVerified}
                    title={
                      !patientData.bhyt.isVerified
                        ? 'Vui lòng xác minh thẻ BHYT trước khi áp dụng bổ sung vào hóa đơn'
                        : undefined
                    }
                    className="px-4 py-2.5 bg-white border-2 border-blue-600 text-blue-600 hover:bg-blue-50 disabled:border-gray-300 disabled:text-gray-400 disabled:cursor-not-allowed font-semibold rounded-xl text-sm transition-colors flex items-center gap-2 cursor-pointer"
                  >
                    {isApplyingInvoice ? <Loader2 className="w-4 h-4 animate-spin" /> : <Receipt className="w-4 h-4" />}
                    Áp dụng BHYT bổ sung cho HĐ này
                  </button>
                  <button
                    type="button"
                    onClick={handleGoToFee}
                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl text-sm transition-colors flex items-center gap-2 shadow-sm cursor-pointer"
                  >
                    Chuyển sang Thu phí <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-8 text-center">
              <FileText className="w-10 h-10 text-gray-300 mx-auto mb-2" />
              <h3 className="text-base font-semibold text-gray-900">Không có hóa đơn chờ thanh toán</h3>
              <p className="text-sm text-gray-500 mt-1">
                Hóa đơn sẽ được tự động tạo và áp dụng BHYT đã xác minh ngay khi bác sĩ hoàn tất khám.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Pending & Verified BHYT Patient Queue */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/40">
          <div>
            <h2 className="font-bold text-gray-900 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-blue-600" />
              Danh sách thẻ BHYT bệnh nhân đã khai báo
              {pendingCount > 0 && (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
                  {pendingCount} chờ xác minh
                </span>
              )}
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Chọn một bệnh nhân để kiểm tra thẻ BHYT và xác minh tại quầy
            </p>
          </div>
          <button
            type="button"
            onClick={loadQueue}
            disabled={isLoadingQueue}
            className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-600 transition cursor-pointer"
            title="Làm mới danh sách"
          >
            <RefreshCw className={`w-4 h-4 ${isLoadingQueue ? 'animate-spin text-blue-600' : ''}`} />
          </button>
        </div>

        <div className="overflow-x-auto">
          {isLoadingQueue ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-gray-500">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600" /> Đang tải danh sách...
            </div>
          ) : queueList.length === 0 ? (
            <div className="py-12 text-center text-sm text-gray-500">
              Chưa có bệnh nhân nào khai báo thẻ BHYT trên hệ thống.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-gray-50/80 border-b border-gray-100 text-xs uppercase text-gray-500 font-semibold">
                  <th className="px-6 py-3.5">Bệnh nhân</th>
                  <th className="px-6 py-3.5">Mã thẻ BHYT</th>
                  <th className="px-6 py-3.5">Nhóm đối tượng / Mức hưởng</th>
                  <th className="px-6 py-3.5 text-center">Trạng thái</th>
                  <th className="px-6 py-3.5 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {queueList.map((item) => (
                  <tr
                    key={item.patientId}
                    onClick={() => {
                      setSearchQuery(item.patientCode);
                      loadPatientByQuery(item.patientCode);
                    }}
                    className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                  >
                    <td className="px-6 py-3.5">
                      <div className="flex items-center gap-3">
                        <PatientAvatar fullName={item.name} size="xs" />
                        <div>
                          <div className="font-semibold text-gray-900">{item.name}</div>
                          <div className="text-xs text-gray-500">
                            {item.patientCode} • {item.phone}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-3.5 font-mono font-bold text-blue-700">{item.bhytCode}</td>
                    <td className="px-6 py-3.5">
                      <div className="font-semibold text-gray-800">{item.coveragePercent}%</div>
                      <div className="text-xs text-gray-500 max-w-xs truncate" title={item.groupLabel}>
                        {item.groupLabel}
                      </div>
                    </td>
                    <td className="px-6 py-3.5 text-center">
                      {item.verificationStatus === 'VERIFIED' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Đã xác minh
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          <Clock className="w-3.5 h-3.5" /> Chờ xác minh
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSearchQuery(item.patientCode);
                          loadPatientByQuery(item.patientCode);
                        }}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-600 hover:text-white transition cursor-pointer"
                      >
                        {item.verificationStatus === 'VERIFIED' ? 'Xem chi tiết' : 'Kiểm tra & Xác minh'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

export default function InsurancePage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600 mr-2" />
          Đang tải quản lý BHYT...
        </div>
      }
    >
      <InsurancePageContent />
    </Suspense>
  );
}
