'use client';

import React, { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Search, CheckCircle2, AlertCircle, ArrowRight,
  Wallet, Clock, AlertTriangle, RefreshCw, Loader2, BellRing
} from 'lucide-react';
import { getUnpaidInvoices, searchInvoice } from './actions';
import PatientAvatar from '@/components/PatientAvatar';

interface UnpaidFeeInvoiceItem {
  id: number;
  invoiceCode: string;
  status: string;
  isAwaitingConfirmation: boolean;
  requestedPaymentMethod: string | null;
  requestedAt: string | null;
  isOverdue: boolean;
  date: string;
  dueDate: string;
  specialty: string;
  patient: {
    id: string;
    name: string;
    phone: string;
  };
  insuranceAmount: number;
  finalAmount: number;
}

function FeeListContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get('q') || '';

  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [isSearching, setIsSearching] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const [unpaidInvoices, setUnpaidInvoices] = useState<UnpaidFeeInvoiceItem[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadedTick, setLoadedTick] = useState(-1);
  const [statusTab, setStatusTab] = useState<'ALL' | 'AWAITING_CONFIRM' | 'PENDING' | 'OVERDUE'>('ALL');

  useEffect(() => {
    let cancelled = false;
    const fetchList = async () => {
      try {
        const res = await getUnpaidInvoices();
        if (!cancelled && res.success && res.data) {
          setUnpaidInvoices(res.data);
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (!cancelled) {
          setLoadedTick(reloadTick);
        }
      }
    };
    fetchList();
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const isLoadingList = loadedTick !== reloadTick;
  const loadUnpaidInvoices = () => setReloadTick((tick) => tick + 1);

  const handleOpenFeeDetail = (invoiceCode: string) => {
    router.push(`/receptionist/fee/${encodeURIComponent(invoiceCode)}`);
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      setErrorMessage('');
      return;
    }

    setIsSearching(true);
    setErrorMessage('');

    try {
      const res = await searchInvoice(searchQuery);
      if (res.success && res.data) {
        handleOpenFeeDetail(res.data.invoiceCode);
      } else {
        setErrorMessage(res.message || 'Không tìm thấy hóa đơn chưa thanh toán phù hợp.');
      }
    } catch {
      setErrorMessage('Có lỗi xảy ra. Vui lòng thử lại.');
    } finally {
      setIsSearching(false);
    }
  };

  const awaitingConfirmCount = unpaidInvoices.filter((inv) => inv.isAwaitingConfirmation).length;
  const overdueCount = unpaidInvoices.filter((inv) => inv.isOverdue).length;
  const pendingCount = unpaidInvoices.filter((inv) => !inv.isOverdue && !inv.isAwaitingConfirmation).length;

  const filteredUnpaidInvoices = unpaidInvoices.filter((inv) => {
    const matchesTab =
      statusTab === 'ALL' ||
      (statusTab === 'AWAITING_CONFIRM' && inv.isAwaitingConfirmation) ||
      (statusTab === 'OVERDUE' && inv.isOverdue) ||
      (statusTab === 'PENDING' && !inv.isOverdue && !inv.isAwaitingConfirmation);

    const q = searchQuery.trim().toLowerCase();
    const matchesQuery =
      !q ||
      inv.invoiceCode.toLowerCase().includes(q) ||
      inv.patient.name.toLowerCase().includes(q) ||
      inv.patient.id.toLowerCase().includes(q) ||
      inv.patient.phone.toLowerCase().includes(q);

    return matchesTab && matchesQuery;
  });

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Thu Phí Bệnh Nhân</h1>
          <p className="text-gray-500 mt-1">
            Danh sách bệnh nhân chưa thanh toán hoặc quá hạn — chọn một bệnh nhân để tiến hành thu phí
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
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                className="block w-full pl-12 pr-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-gray-50 transition-all text-gray-900"
                placeholder="Tìm nhanh theo tên, mã bệnh nhân, SĐT hoặc mã hóa đơn..."
              />
            </div>
            <button
              type="submit"
              disabled={isSearching || !searchQuery.trim()}
              className="px-8 py-3 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-medium rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
            >
              {isSearching ? (
                <span className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
              ) : (
                'Tìm kiếm'
              )}
            </button>
          </div>
          {errorMessage && (
            <p className="text-red-500 text-sm flex items-center gap-1 mt-1">
              <AlertCircle className="h-4 w-4" /> {errorMessage}
            </p>
          )}
        </form>
      </div>

      {/* Unpaid & Overdue Patients Table */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gray-50/40">
          <div>
            <h2 className="font-bold text-gray-900 flex items-center gap-2">
              <Wallet className="h-5 w-5 text-blue-600" />
              Danh sách bệnh nhân chưa thanh toán / quá hạn
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Bấm vào một bệnh nhân để mở trang chi tiết thu phí và xác nhận thanh toán
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center bg-gray-100 p-1 rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => setStatusTab('ALL')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  statusTab === 'ALL' ? 'bg-white text-blue-600 shadow-xs' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                Tất cả ({unpaidInvoices.length})
              </button>
              <button
                type="button"
                onClick={() => setStatusTab('AWAITING_CONFIRM')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer inline-flex items-center gap-1.5 ${
                  statusTab === 'AWAITING_CONFIRM'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : awaitingConfirmCount > 0
                      ? 'text-blue-700 hover:text-blue-900'
                      : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {awaitingConfirmCount > 0 && (
                  <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />
                )}
                Chờ xác nhận ({awaitingConfirmCount})
              </button>
              <button
                type="button"
                onClick={() => setStatusTab('PENDING')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  statusTab === 'PENDING' ? 'bg-white text-amber-600 shadow-xs' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                Chờ thanh toán ({pendingCount})
              </button>
              <button
                type="button"
                onClick={() => setStatusTab('OVERDUE')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  statusTab === 'OVERDUE' ? 'bg-white text-red-600 shadow-xs' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                Quá hạn ({overdueCount})
              </button>
            </div>
            <button
              type="button"
              onClick={loadUnpaidInvoices}
              disabled={isLoadingList}
              className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-600 transition cursor-pointer disabled:opacity-50"
              title="Làm mới danh sách"
            >
              <RefreshCw className={`h-4 w-4 ${isLoadingList ? 'animate-spin text-blue-600' : ''}`} />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          {isLoadingList ? (
            <div className="py-16 flex items-center justify-center gap-2 text-sm text-gray-500">
              <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
              Đang tải danh sách chờ thu phí...
            </div>
          ) : filteredUnpaidInvoices.length === 0 ? (
            <div className="py-16 text-center text-sm text-gray-500">
              <CheckCircle2 className="h-10 w-10 text-emerald-400 mx-auto mb-2" />
              Hiện không có hóa đơn chưa thanh toán hoặc quá hạn nào phù hợp.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-gray-50/80 border-b border-gray-100 text-xs uppercase text-gray-500 font-semibold">
                  <th className="px-6 py-3.5 whitespace-nowrap">Mã HĐ</th>
                  <th className="px-6 py-3.5 whitespace-nowrap">Bệnh nhân</th>
                  <th className="px-6 py-3.5 whitespace-nowrap">Ngày khám</th>
                  <th className="px-6 py-3.5 whitespace-nowrap text-center">Trạng thái</th>
                  <th className="px-6 py-3.5 whitespace-nowrap text-right">Khách phải trả</th>
                  <th className="px-6 py-3.5 whitespace-nowrap text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredUnpaidInvoices.map((inv) => (
                  <tr
                    key={inv.id}
                    onClick={() => handleOpenFeeDetail(inv.invoiceCode)}
                    className={`cursor-pointer transition-colors group ${
                      inv.isAwaitingConfirmation
                        ? 'bg-blue-50/40 hover:bg-blue-50/80'
                        : 'hover:bg-blue-50/50'
                    }`}
                  >
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className="font-bold text-blue-600 group-hover:underline">
                        #{inv.invoiceCode}
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-3">
                        <PatientAvatar fullName={inv.patient.name} size="xs" />
                        <div>
                          <div className="font-semibold text-gray-900">{inv.patient.name}</div>
                          <div className="text-xs text-gray-500">
                            {inv.patient.id} • {inv.patient.phone}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-gray-600">
                      <div>{inv.date}</div>
                      {inv.dueDate && (
                        <div className={`text-xs font-medium ${inv.isOverdue ? 'text-red-600' : 'text-gray-400'}`}>
                          Hạn TT: {inv.dueDate}
                        </div>
                      )}
                      <div className="text-xs text-gray-400">{inv.specialty}</div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-center">
                      {inv.isAwaitingConfirmation ? (
                        <div className="inline-flex flex-col items-center gap-1">
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200">
                            <BellRing className="h-3 w-3" /> Chờ lễ tân xác nhận
                          </span>
                          <span className="text-[11px] font-semibold text-blue-700">
                            {inv.requestedPaymentMethod?.toLowerCase().includes('chuyển khoản')
                              ? 'Khách báo chuyển khoản'
                              : 'Khách hẹn TT tại quầy'}
                          </span>
                          {inv.isOverdue && (
                            <span className="text-[10px] font-bold text-red-600">
                              (Quá hạn TT)
                            </span>
                          )}
                        </div>
                      ) : inv.isOverdue ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-red-50 text-red-700 border border-red-200">
                          <AlertTriangle className="h-3 w-3" /> Quá hạn
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                          <Clock className="h-3 w-3" /> Chờ thanh toán
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right">
                      <div className="font-bold text-blue-600">
                        {inv.finalAmount.toLocaleString('vi-VN')} đ
                      </div>
                      {inv.insuranceAmount > 0 && (
                        <div className="text-[11px] text-green-600">
                          BHYT: -{inv.insuranceAmount.toLocaleString('vi-VN')} đ
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenFeeDetail(inv.invoiceCode);
                        }}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          inv.isAwaitingConfirmation
                            ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-xs'
                            : 'bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-600 hover:text-white'
                        }`}
                      >
                        {inv.isAwaitingConfirmation ? 'Xác nhận thu' : 'Thu phí'}{' '}
                        <ArrowRight className="h-3.5 w-3.5" />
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

export default function FeePage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
        </div>
      }
    >
      <FeeListContent />
    </Suspense>
  );
}
