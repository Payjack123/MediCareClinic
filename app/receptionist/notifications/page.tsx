'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  CalendarCheck,
  CalendarClock,
  Check,
  CheckCheck,
  CreditCard,
  TestTube,
  Pill,
  AlertTriangle,
  AlertCircle,
  Info,
  Search,
  RefreshCw,
  ArrowRight,
  FileCheck2,
  ShieldPlus,
  UserCheck,
  Users,
  ChevronDown,
  ChevronUp,
  Clock,
  LayoutGrid,
} from 'lucide-react';
import {
  markNotificationAsRead,
  markAllNotificationsAsRead,
} from '@/app/actions/notifications';
import {
  NOTIFICATIONS_REFRESH_EVENT,
  notifyNotificationsUpdated,
} from '@/lib/notifications-client';
import {
  getReceptionistNotificationsPageData,
  type ReceptionistDeskOverview,
  type ReceptionistNotificationItem,
} from './actions';

type CategoryKey =
  | 'all'
  | 'INSURANCE'
  | 'PAYMENT'
  | 'APPOINTMENT'
  | 'COMPLETED'
  | 'ALERT';

type OverviewTabKey = 'summary' | 'checkin' | 'queue' | 'bhyt' | 'fee';

const EMPTY_OVERVIEW: ReceptionistDeskOverview = {
  pendingCheckIns: [],
  queueItems: [],
  waitingQueueCount: 0,
  examiningCount: 0,
  pendingBhytRequests: [],
  pendingInvoices: [],
  awaitingConfirmCount: 0,
  overdueInvoiceCount: 0,
  totalPendingAmount: 0,
};

function getCategoryForType(type: string): Exclude<CategoryKey, 'all'> | 'OTHER' {
  switch (type) {
    case 'INSURANCE':
      return 'INSURANCE';
    case 'PAYMENT':
      return 'PAYMENT';
    case 'APPOINTMENT':
    case 'FOLLOW_UP':
      return 'APPOINTMENT';
    case 'SUCCESS':
    case 'LAB':
    case 'TEST':
    case 'PRESCRIPTION':
    case 'INFO':
      return 'COMPLETED';
    case 'WARNING':
    case 'DANGER':
      return 'ALERT';
    default:
      return 'OTHER';
  }
}

function getNotificationMeta(type: string) {
  switch (type) {
    case 'INSURANCE':
      return {
        label: 'Bảo hiểm y tế (BHYT)',
        badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
        iconBoxClass: 'bg-sky-50 text-sky-600 border-sky-100',
        Icon: ShieldPlus,
      };
    case 'PAYMENT':
      return {
        label: 'Thanh toán & Viện phí',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        iconBoxClass: 'bg-emerald-50 text-emerald-600 border-emerald-100',
        Icon: CreditCard,
      };
    case 'APPOINTMENT':
      return {
        label: 'Lịch hẹn & Tiếp đón',
        badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
        iconBoxClass: 'bg-blue-50 text-blue-600 border-blue-100',
        Icon: CalendarCheck,
      };
    case 'FOLLOW_UP':
      return {
        label: 'Lịch tái khám',
        badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
        iconBoxClass: 'bg-orange-50 text-orange-600 border-orange-100',
        Icon: CalendarClock,
      };
    case 'SUCCESS':
      return {
        label: 'Hoàn tất khám',
        badgeClass: 'bg-green-50 text-green-700 border-green-200',
        iconBoxClass: 'bg-green-50 text-green-600 border-green-100',
        Icon: FileCheck2,
      };
    case 'LAB':
    case 'TEST':
      return {
        label: 'Xét nghiệm',
        badgeClass: 'bg-teal-50 text-teal-700 border-teal-200',
        iconBoxClass: 'bg-teal-50 text-teal-600 border-teal-100',
        Icon: TestTube,
      };
    case 'PRESCRIPTION':
      return {
        label: 'Đơn thuốc',
        badgeClass: 'bg-purple-50 text-purple-700 border-purple-200',
        iconBoxClass: 'bg-purple-50 text-purple-600 border-purple-100',
        Icon: Pill,
      };
    case 'WARNING':
      return {
        label: 'Lưu ý',
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
        iconBoxClass: 'bg-amber-50 text-amber-600 border-amber-100',
        Icon: AlertTriangle,
      };
    case 'DANGER':
      return {
        label: 'Cảnh báo',
        badgeClass: 'bg-red-50 text-red-700 border-red-200',
        iconBoxClass: 'bg-red-50 text-red-600 border-red-100',
        Icon: AlertCircle,
      };
    default:
      return {
        label: 'Hệ thống',
        badgeClass: 'bg-gray-100 text-gray-700 border-gray-200',
        iconBoxClass: 'bg-gray-50 text-blue-600 border-gray-200',
        Icon: Info,
      };
  }
}

export default function ReceptionistNotificationsPage() {
  const router = useRouter();
  const [notifications, setNotifications] = useState<ReceptionistNotificationItem[]>([]);
  const [overview, setOverview] = useState<ReceptionistDeskOverview>(EMPTY_OVERVIEW);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadedTick, setLoadedTick] = useState(-1);
  const [loadError, setLoadError] = useState('');

  const [overviewTab, setOverviewTab] = useState<OverviewTabKey>('summary');
  const [isOverviewOpen, setIsOverviewOpen] = useState(true);

  const [category, setCategory] = useState<CategoryKey>('all');
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isMarkingAll, setIsMarkingAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const loadData = async () => {
      try {
        const res = await getReceptionistNotificationsPageData();
        if (cancelled) return;
        if (res.success && res.data) {
          setNotifications(res.data.notifications);
          setOverview(res.data.overview);
          setLoadError('');
        } else {
          setLoadError(res.message || 'Không thể tải danh sách thông báo.');
        }
      } catch {
        if (!cancelled) {
          setLoadError('Không thể tải danh sách thông báo.');
        }
      } finally {
        if (!cancelled) {
          setLoadedTick(reloadTick);
        }
      }
    };

    loadData();
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  useEffect(() => {
    const handleExternalRefresh = () => {
      setReloadTick((tick) => tick + 1);
    };
    window.addEventListener(NOTIFICATIONS_REFRESH_EVENT, handleExternalRefresh);
    return () => {
      window.removeEventListener(NOTIFICATIONS_REFRESH_EVENT, handleExternalRefresh);
    };
  }, []);

  const isLoading = loadedTick === -1;
  const isRefreshing = loadedTick !== reloadTick && loadedTick !== -1;

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const insuranceCount = notifications.filter((n) => n.type === 'INSURANCE').length;
  const paymentCount = notifications.filter((n) => n.type === 'PAYMENT').length;
  const appointmentCount = notifications.filter((n) => getCategoryForType(n.type) === 'APPOINTMENT').length;
  const completedCount = notifications.filter((n) => getCategoryForType(n.type) === 'COMPLETED').length;
  const alertCount = notifications.filter((n) => getCategoryForType(n.type) === 'ALERT').length;

  const totalActionItems =
    overview.pendingCheckIns.length +
    overview.queueItems.length +
    overview.pendingBhytRequests.length +
    overview.pendingInvoices.length;

  const handleSelectOverviewCard = (tab: OverviewTabKey) => {
    setIsOverviewOpen(true);
    setOverviewTab((prev) => (prev === tab ? 'summary' : tab));
  };

  const handleMarkOneAsRead = async (notifId: number) => {
    setNotifications((prev) =>
      prev.map((item) => (item.id === notifId ? { ...item, isRead: true } : item))
    );
    await markNotificationAsRead(notifId);
    notifyNotificationsUpdated();
  };

  const handleOpenNotification = async (notif: ReceptionistNotificationItem) => {
    if (!notif.isRead) {
      setNotifications((prev) =>
        prev.map((item) => (item.id === notif.id ? { ...item, isRead: true } : item))
      );
      await markNotificationAsRead(notif.id);
      notifyNotificationsUpdated();
    }
    if (notif.link) {
      router.push(notif.link);
    }
  };

  const handleMarkAllAsRead = async () => {
    if (unreadCount === 0 || isMarkingAll) return;
    setIsMarkingAll(true);
    const res = await markAllNotificationsAsRead();
    if (res.success) {
      setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
      notifyNotificationsUpdated();
    }
    setIsMarkingAll(false);
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredNotifications = notifications.filter((notif) => {
    if (onlyUnread && notif.isRead) return false;
    if (category !== 'all' && getCategoryForType(notif.type) !== category) return false;
    if (normalizedSearch) {
      const haystack = `${notif.title} ${notif.message}`.toLowerCase();
      if (!haystack.includes(normalizedSearch)) return false;
    }
    return true;
  });

  const categoryTabs: { key: CategoryKey; label: string; count: number }[] = [
    { key: 'all', label: 'Tất cả', count: notifications.length },
    { key: 'INSURANCE', label: 'Bảo hiểm y tế (BHYT)', count: insuranceCount },
    { key: 'PAYMENT', label: 'Thanh toán & Viện phí', count: paymentCount },
    { key: 'APPOINTMENT', label: 'Lịch hẹn & Tiếp đón', count: appointmentCount },
    { key: 'COMPLETED', label: 'Khám xong & Hệ thống', count: completedCount },
    { key: 'ALERT', label: 'Cảnh báo & Quá hạn', count: alertCount },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-8">
      {/* PAGE HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <Bell className="w-6 h-6 text-[#2563EB]" />
            Thông báo & Tổng quan quầy lễ tân
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Nắm nhanh tình hình tiếp đón, hàng đợi khám, thẻ BHYT chờ xác nhận % và hóa đơn viện phí tại quầy
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setReloadTick((tick) => tick + 1)}
            disabled={isLoading || isRefreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            <RefreshCw size={14} className={isLoading || isRefreshing ? 'animate-spin' : ''} />
            Làm mới
          </button>
          <button
            type="button"
            onClick={handleMarkAllAsRead}
            disabled={unreadCount === 0 || isMarkingAll}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#2563EB] hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <CheckCheck size={15} />
            {isMarkingAll ? 'Đang xử lý...' : 'Đánh dấu tất cả đã đọc'}
          </button>
        </div>
      </div>

      {/* 4 THẺ TỔNG QUAN TƯƠNG TÁC (BẤM ĐỂ LỌC NHANH TỪNG MẢNG) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => handleSelectOverviewCard('checkin')}
          className={`text-left bg-white rounded-2xl border p-4 shadow-sm transition-all hover:shadow-md ${
            isOverviewOpen && overviewTab === 'checkin'
              ? 'border-blue-500 ring-2 ring-blue-500/15'
              : 'border-slate-200/80 hover:border-blue-200'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#2563EB] flex items-center justify-center">
              <UserCheck size={19} />
            </div>
            <span className="text-[11px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full">
              Hôm nay
            </span>
          </div>
          <p className="text-xs font-medium text-slate-500">Chờ check-in</p>
          <div className="flex items-baseline justify-between mt-0.5">
            <p className="text-2xl font-black text-slate-900">{overview.pendingCheckIns.length}</p>
            <span className="text-xs font-semibold text-blue-600">Chi tiết →</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleSelectOverviewCard('queue')}
          className={`text-left bg-white rounded-2xl border p-4 shadow-sm transition-all hover:shadow-md ${
            isOverviewOpen && overviewTab === 'queue'
              ? 'border-purple-500 ring-2 ring-purple-500/15'
              : 'border-slate-200/80 hover:border-purple-200'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
              <Users size={19} />
            </div>
            <span className="text-[11px] font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full">
              {overview.examiningCount} đang khám
            </span>
          </div>
          <p className="text-xs font-medium text-slate-500">Hàng đợi phòng khám</p>
          <div className="flex items-baseline justify-between mt-0.5">
            <p className="text-2xl font-black text-slate-900">{overview.queueItems.length}</p>
            <span className="text-xs font-semibold text-purple-600">
              {overview.waitingQueueCount} chờ gọi →
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleSelectOverviewCard('bhyt')}
          className={`text-left bg-white rounded-2xl border p-4 shadow-sm transition-all hover:shadow-md ${
            isOverviewOpen && overviewTab === 'bhyt'
              ? 'border-sky-500 ring-2 ring-sky-500/15'
              : 'border-slate-200/80 hover:border-sky-200'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center">
              <ShieldPlus size={19} />
            </div>
            {overview.pendingBhytRequests.length > 0 ? (
              <span className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                Cần duyệt
              </span>
            ) : (
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                Đã xử lý
              </span>
            )}
          </div>
          <p className="text-xs font-medium text-slate-500">BHYT chờ xác nhận %</p>
          <div className="flex items-baseline justify-between mt-0.5">
            <p className="text-2xl font-black text-sky-600">{overview.pendingBhytRequests.length}</p>
            <span className="text-xs font-semibold text-sky-600">Xác minh →</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleSelectOverviewCard('fee')}
          className={`text-left bg-white rounded-2xl border p-4 shadow-sm transition-all hover:shadow-md ${
            isOverviewOpen && overviewTab === 'fee'
              ? 'border-emerald-500 ring-2 ring-emerald-500/15'
              : 'border-slate-200/80 hover:border-emerald-200'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CreditCard size={19} />
            </div>
            {overview.awaitingConfirmCount > 0 ? (
              <span className="text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full">
                {overview.awaitingConfirmCount} chờ XN
              </span>
            ) : overview.overdueInvoiceCount > 0 ? (
              <span className="text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full">
                {overview.overdueInvoiceCount} quá hạn
              </span>
            ) : (
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                Thu phí
              </span>
            )}
          </div>
          <p className="text-xs font-medium text-slate-500">Hóa đơn chờ thanh toán</p>
          <div className="flex items-baseline justify-between mt-0.5">
            <p className="text-2xl font-black text-emerald-600">{overview.pendingInvoices.length}</p>
            <span className="text-xs font-bold text-slate-600 truncate max-w-[130px]">
              {overview.totalPendingAmount > 0
                ? `${overview.totalPendingAmount.toLocaleString('vi-VN')} ₫`
                : '0 ₫'}
            </span>
          </div>
        </button>
      </div>

      {/* BẢNG TỔNG QUAN VIỆC CẦN XỬ LÝ TẠI QUẦY (GỌN & ĐẦY ĐỦ 4 MẢNG) */}
      <section className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#2563EB] text-white flex items-center justify-center">
              <LayoutGrid size={16} />
            </div>
            <div>
              <h2 className="text-sm font-black text-slate-900">
                Tổng quan việc cần xử lý tại quầy ({totalActionItems})
              </h2>
              <p className="text-xs text-slate-500">
                Xem nhanh toàn bộ Tiếp đón, Hàng đợi, Xác minh BHYT và Thu phí trên một khung
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-xl p-1 overflow-x-auto">
              {(
                [
                  { key: 'summary', label: 'Tổng quan' },
                  { key: 'checkin', label: `Check-in (${overview.pendingCheckIns.length})` },
                  { key: 'queue', label: `Hàng đợi (${overview.queueItems.length})` },
                  { key: 'bhyt', label: `BHYT % (${overview.pendingBhytRequests.length})` },
                  { key: 'fee', label: `Viện phí (${overview.pendingInvoices.length})` },
                ] as { key: OverviewTabKey; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setIsOverviewOpen(true);
                    setOverviewTab(tab.key);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                    overviewTab === tab.key && isOverviewOpen
                      ? 'bg-[#2563EB] text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setIsOverviewOpen((open) => !open)}
              className="p-2 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50 transition-colors"
              title={isOverviewOpen ? 'Thu gọn tổng quan' : 'Mở rộng tổng quan'}
            >
              {isOverviewOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
          </div>
        </div>

        {isOverviewOpen && (
          <div className="p-5">
            {isLoading ? (
              <div className="py-8 flex items-center justify-center gap-2.5 text-sm text-slate-400">
                <div className="w-5 h-5 border-2 border-[#2563EB] border-t-transparent rounded-full animate-spin"></div>
                Đang tải tổng quan quầy lễ tân...
              </div>
            ) : overviewTab === 'summary' ? (
              /* CHẾ ĐỘ TỔNG QUAN 2x2 GỌN GÀNG CHO CẢ 4 MẢNG */
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 1. Chờ check-in */}
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 flex flex-col">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                      <UserCheck size={15} className="text-[#2563EB]" />
                      Chờ check-in hôm nay ({overview.pendingCheckIns.length})
                    </h3>
                    <Link
                      href="/receptionist/check-in"
                      className="text-xs font-bold text-[#2563EB] hover:underline inline-flex items-center gap-1"
                    >
                      Mở Check-in <ArrowRight size={12} />
                    </Link>
                  </div>
                  {overview.pendingCheckIns.length > 0 ? (
                    <div className="space-y-2">
                      {overview.pendingCheckIns.slice(0, 3).map((item) => (
                        <Link
                          key={item.id}
                          href={item.link}
                          className="flex items-center justify-between gap-2 bg-white border border-slate-100 rounded-lg px-3 py-2 hover:border-blue-200 transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {item.patientName}{' '}
                              <span className="text-slate-400 font-semibold">({item.patientCode})</span>
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              BS. {item.doctorName} · {item.specialty}
                            </p>
                          </div>
                          <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-[11px] font-bold">
                            <Clock size={11} /> {item.bookingTime}
                          </span>
                        </Link>
                      ))}
                      {overview.pendingCheckIns.length > 3 && (
                        <button
                          type="button"
                          onClick={() => setOverviewTab('checkin')}
                          className="text-[11px] font-bold text-blue-600 hover:underline"
                        >
                          + Xem thêm {overview.pendingCheckIns.length - 3} lịch chờ check-in
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      Không có lịch hẹn nào đang chờ check-in hôm nay.
                    </p>
                  )}
                </div>

                {/* 2. Hàng đợi & Đang khám */}
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 flex flex-col">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                      <Users size={15} className="text-purple-600" />
                      Hàng đợi & Phòng khám ({overview.queueItems.length})
                    </h3>
                    <Link
                      href="/receptionist/queue"
                      className="text-xs font-bold text-purple-600 hover:underline inline-flex items-center gap-1"
                    >
                      Mở Hàng đợi <ArrowRight size={12} />
                    </Link>
                  </div>
                  {overview.queueItems.length > 0 ? (
                    <div className="space-y-2">
                      {overview.queueItems.slice(0, 3).map((item) => (
                        <Link
                          key={item.id}
                          href={item.link}
                          className="flex items-center justify-between gap-2 bg-white border border-slate-100 rounded-lg px-3 py-2 hover:border-purple-200 transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {item.patientName}{' '}
                              <span className="text-slate-400 font-semibold">({item.queueNumber})</span>
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              BS. {item.doctorName} · {item.room}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 px-2 py-0.5 rounded text-[11px] font-bold ${
                              item.isExamining
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-purple-50 text-purple-700'
                            }`}
                          >
                            {item.status}
                          </span>
                        </Link>
                      ))}
                      {overview.queueItems.length > 3 && (
                        <button
                          type="button"
                          onClick={() => setOverviewTab('queue')}
                          className="text-[11px] font-bold text-purple-600 hover:underline"
                        >
                          + Xem thêm {overview.queueItems.length - 3} lượt trong hàng đợi
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      Hiện chưa có bệnh nhân nào trong hàng đợi khám.
                    </p>
                  )}
                </div>

                {/* 3. BHYT chờ xác nhận % */}
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 flex flex-col">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                      <ShieldPlus size={15} className="text-sky-600" />
                      BHYT chờ xác nhận % ({overview.pendingBhytRequests.length})
                    </h3>
                    <Link
                      href="/receptionist/insurance"
                      className="text-xs font-bold text-sky-600 hover:underline inline-flex items-center gap-1"
                    >
                      Mở BHYT <ArrowRight size={12} />
                    </Link>
                  </div>
                  {overview.pendingBhytRequests.length > 0 ? (
                    <div className="space-y-2">
                      {overview.pendingBhytRequests.slice(0, 3).map((item) => (
                        <Link
                          key={item.patientId}
                          href={item.link}
                          className="flex items-center justify-between gap-2 bg-white border border-slate-100 rounded-lg px-3 py-2 hover:border-sky-200 transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {item.patientName}{' '}
                              <span className="text-slate-400 font-semibold">({item.patientCode})</span>
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              Thẻ {item.bhytCode} · {item.groupLabel}
                            </p>
                          </div>
                          <span className="shrink-0 px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-100 text-[11px] font-black">
                            {item.coveragePercent}%
                          </span>
                        </Link>
                      ))}
                      {overview.pendingBhytRequests.length > 3 && (
                        <button
                          type="button"
                          onClick={() => setOverviewTab('bhyt')}
                          className="text-[11px] font-bold text-sky-600 hover:underline"
                        >
                          + Xem thêm {overview.pendingBhytRequests.length - 3} thẻ BHYT chờ duyệt
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      Tất cả thẻ BHYT đã được xác minh.
                    </p>
                  )}
                </div>

                {/* 4. Hóa đơn chờ thu phí */}
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 flex flex-col">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                      <CreditCard size={15} className="text-emerald-600" />
                      Hóa đơn chờ thu ({overview.pendingInvoices.length})
                    </h3>
                    <Link
                      href="/receptionist/fee"
                      className="text-xs font-bold text-emerald-600 hover:underline inline-flex items-center gap-1"
                    >
                      Mở Thu phí <ArrowRight size={12} />
                    </Link>
                  </div>
                  {overview.pendingInvoices.length > 0 ? (
                    <div className="space-y-2">
                      {overview.pendingInvoices.slice(0, 3).map((inv) => (
                        <Link
                          key={inv.id}
                          href={inv.link}
                          className="flex items-center justify-between gap-2 bg-white border border-slate-100 rounded-lg px-3 py-2 hover:border-emerald-200 transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {inv.patientName}{' '}
                              <span className="text-slate-400 font-semibold">({inv.invoiceCode})</span>
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {inv.isAwaitingConfirmation ? (
                                <span className="text-blue-600 font-bold">
                                  {inv.requestedPaymentMethod?.toLowerCase().includes('chuyển khoản')
                                    ? 'Khách báo chuyển khoản — Chờ XN'
                                    : 'Khách hẹn TT tại quầy — Chờ XN'}
                                </span>
                              ) : inv.isOverdue ? (
                                <span className="text-red-600 font-bold">Quá hạn thanh toán</span>
                              ) : (
                                'Chờ thanh toán'
                              )}
                            </p>
                          </div>
                          <span className="shrink-0 text-xs font-black text-emerald-700">
                            {inv.finalAmount.toLocaleString('vi-VN')} ₫
                          </span>
                        </Link>
                      ))}
                      {overview.pendingInvoices.length > 3 && (
                        <button
                          type="button"
                          onClick={() => setOverviewTab('fee')}
                          className="text-[11px] font-bold text-emerald-600 hover:underline"
                        >
                          + Xem thêm {overview.pendingInvoices.length - 3} hóa đơn chờ thu
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      Không có hóa đơn nào đang chờ thu phí.
                    </p>
                  )}
                </div>
              </div>
            ) : overviewTab === 'checkin' ? (
              <div className="space-y-2">
                {overview.pendingCheckIns.length > 0 ? (
                  overview.pendingCheckIns.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 border border-slate-200/70 rounded-xl px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900">
                          {item.patientName}{' '}
                          <span className="text-xs text-blue-600 font-bold">({item.patientCode})</span>
                        </p>
                        <p className="text-xs text-slate-500">
                          Mã lịch: <strong>{item.appointmentCode}</strong> · Giờ hẹn: <strong>{item.bookingTime}</strong> · BS. {item.doctorName} ({item.specialty})
                        </p>
                      </div>
                      <Link
                        href={item.link}
                        className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-bold hover:bg-blue-700 transition-colors inline-flex items-center gap-1"
                      >
                        Thực hiện Check-in <ArrowRight size={13} />
                      </Link>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-slate-400 text-center py-6">
                    Không có bệnh nhân nào đang chờ check-in hôm nay.
                  </p>
                )}
              </div>
            ) : overviewTab === 'queue' ? (
              <div className="space-y-2">
                {overview.queueItems.length > 0 ? (
                  overview.queueItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 border border-slate-200/70 rounded-xl px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900">
                          {item.patientName}{' '}
                          <span className="text-xs text-purple-600 font-bold">({item.queueNumber})</span>
                        </p>
                        <p className="text-xs text-slate-500">
                          {item.patientCode} · BS. {item.doctorName} · {item.room}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                            item.isExamining
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-purple-50 text-purple-700 border border-purple-200'
                          }`}
                        >
                          {item.status}
                        </span>
                        <Link
                          href={item.link}
                          className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-100 transition-colors"
                        >
                          Mở hàng đợi
                        </Link>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-slate-400 text-center py-6">
                    Hàng đợi hiện đang trống.
                  </p>
                )}
              </div>
            ) : overviewTab === 'bhyt' ? (
              <div className="space-y-2">
                {overview.pendingBhytRequests.length > 0 ? (
                  overview.pendingBhytRequests.map((item) => (
                    <div
                      key={item.patientId}
                      className="flex flex-wrap items-center justify-between gap-3 bg-sky-50/40 border border-sky-200/80 rounded-xl px-4 py-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-slate-900">
                            {item.patientName}{' '}
                            <span className="text-xs text-blue-600 font-bold">({item.patientCode})</span>
                          </p>
                          <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 text-xs font-black">
                            Đề nghị hưởng {item.coveragePercent}%
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Mã thẻ: <strong className="font-mono">{item.bhytCode}</strong> · Đối tượng: <strong>{item.groupLabel}</strong> · SĐT: {item.phone}
                        </p>
                      </div>
                      <Link
                        href={item.link}
                        className="px-3.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 transition-colors inline-flex items-center gap-1"
                      >
                        Xác nhận mức hưởng <ArrowRight size={13} />
                      </Link>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-slate-400 text-center py-6">
                    Không có thẻ BHYT nào đang chờ xác nhận mức hưởng %.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {overview.pendingInvoices.length > 0 ? (
                  overview.pendingInvoices.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 border border-slate-200/70 rounded-xl px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900">
                          {inv.patientName}{' '}
                          <span className="text-xs text-slate-500 font-semibold">({inv.patientCode})</span>
                        </p>
                        <p className="text-xs text-slate-500">
                          Hóa đơn: <strong>{inv.invoiceCode}</strong> ·{' '}
                          {inv.isAwaitingConfirmation ? (
                            <span className="text-blue-600 font-bold">
                              {inv.requestedPaymentMethod?.toLowerCase().includes('chuyển khoản')
                                ? 'Khách báo chuyển khoản — Chờ lễ tân xác nhận'
                                : 'Khách hẹn thanh toán tại quầy — Chờ xác nhận'}
                            </span>
                          ) : inv.isOverdue ? (
                            <span className="text-red-600 font-bold">Quá hạn thanh toán</span>
                          ) : (
                            'Chờ thanh toán'
                          )}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-sm font-black text-emerald-700">
                          {inv.finalAmount.toLocaleString('vi-VN')} ₫
                        </span>
                        <Link
                          href={inv.link}
                          className={`px-3.5 py-1.5 rounded-lg text-white text-xs font-bold transition-colors inline-flex items-center gap-1 ${
                            inv.isAwaitingConfirmation
                              ? 'bg-blue-600 hover:bg-blue-700'
                              : 'bg-emerald-600 hover:bg-emerald-700'
                          }`}
                        >
                          {inv.isAwaitingConfirmation ? 'Xác nhận ngay' : 'Thu phí'}{' '}
                          <ArrowRight size={13} />
                        </Link>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-slate-400 text-center py-6">
                    Không có hóa đơn nào đang chờ thanh toán.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {loadError && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-2xl px-5 py-3.5 flex items-center gap-2.5 text-sm font-semibold">
          <AlertTriangle size={18} className="shrink-0 text-red-600" />
          <span>{loadError}</span>
        </div>
      )}

      {/* BỘ LỌC & DANH SÁCH THÔNG BÁO */}
      <section className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="p-5 border-b border-slate-100 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-black text-slate-900">Lịch sử thông báo</h2>
              {unreadCount > 0 && (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-50 text-red-600 border border-red-100">
                  {unreadCount} chưa đọc
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative w-full sm:w-72">
                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm theo tên BN, mã BHYT, mã HĐ..."
                  className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
              </div>

              <div className="inline-flex rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setOnlyUnread(false)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    !onlyUnread
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Tất cả
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyUnread(true)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    onlyUnread
                      ? 'bg-white text-[#2563EB] shadow-xs'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Chưa đọc ({unreadCount})
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
            {categoryTabs.map((tab) => {
              const isActive = category === tab.key;
              return (
                <button
                  type="button"
                  key={tab.key}
                  onClick={() => setCategory(tab.key)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-all ${
                    isActive
                      ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                      isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {isLoading ? (
          <div className="py-16 flex flex-col items-center justify-center text-slate-400 gap-3">
            <div className="w-8 h-8 border-4 border-[#2563EB] border-t-transparent rounded-full animate-spin"></div>
            <p className="text-sm">Đang tải danh sách thông báo...</p>
          </div>
        ) : filteredNotifications.length > 0 ? (
          <div className="divide-y divide-slate-100">
            {filteredNotifications.map((notif) => {
              const meta = getNotificationMeta(notif.type);
              const IconComponent = meta.Icon;
              return (
                <div
                  key={notif.id}
                  className={`p-5 transition-colors flex flex-col sm:flex-row sm:items-start gap-4 ${
                    notif.isRead ? 'bg-white hover:bg-slate-50/70' : 'bg-blue-50/35 hover:bg-blue-50/60'
                  }`}
                >
                  <div
                    className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${meta.iconBoxClass}`}
                  >
                    <IconComponent size={20} />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border uppercase tracking-wide ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      {!notif.isRead && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-600 text-white">
                          Mới
                        </span>
                      )}
                      <span className="text-xs text-slate-400 ml-auto">
                        {new Date(notif.createdAt).toLocaleString('vi-VN')}
                      </span>
                    </div>

                    <h3
                      className={`text-sm sm:text-[15px] leading-snug ${
                        notif.isRead ? 'font-semibold text-slate-700' : 'font-black text-slate-900'
                      }`}
                    >
                      {notif.title}
                    </h3>
                    <p className="text-sm text-slate-600 mt-1 leading-relaxed break-words">
                      {notif.message}
                    </p>

                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      {notif.link && (
                        <button
                          type="button"
                          onClick={() => handleOpenNotification(notif)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white border border-blue-200 text-[#2563EB] hover:bg-blue-50 text-xs font-bold transition-colors shadow-xs"
                        >
                          {notif.type === 'INSURANCE'
                            ? 'Kiểm tra & xác nhận BHYT'
                            : notif.type === 'PAYMENT' && notif.link.startsWith('/receptionist/fee/')
                              ? 'Kiểm tra & xác nhận thu tiền'
                              : 'Xem chi tiết'}{' '}
                          <ArrowRight size={13} />
                        </button>
                      )}
                      {!notif.isRead && (
                        <button
                          type="button"
                          onClick={() => handleMarkOneAsRead(notif.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
                        >
                          <Check size={13} /> Đánh dấu đã đọc
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="py-16 px-6 text-center">
            <div className="w-16 h-16 rounded-full bg-slate-50 border border-slate-100 flex items-center justify-center mx-auto mb-4 text-slate-300">
              <Bell size={28} />
            </div>
            <h3 className="text-base font-bold text-slate-900 mb-1">
              {onlyUnread || category !== 'all' || searchQuery.trim()
                ? 'Không có thông báo phù hợp với bộ lọc'
                : 'Chưa có thông báo nào'}
            </h3>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              {onlyUnread || category !== 'all' || searchQuery.trim()
                ? 'Thử chọn danh mục khác hoặc xóa từ khóa tìm kiếm.'
                : 'Mọi thông báo về xác nhận mức hưởng BHYT, thanh toán viện phí, lượt khám hoàn tất và lịch hẹn sẽ hiển thị tại đây.'}
            </p>
            {(onlyUnread || category !== 'all' || searchQuery.trim()) && (
              <button
                type="button"
                onClick={() => {
                  setCategory('all');
                  setOnlyUnread(false);
                  setSearchQuery('');
                }}
                className="mt-4 px-4 py-2 bg-blue-50 text-[#2563EB] hover:bg-blue-100 rounded-xl text-xs font-bold transition-colors"
              >
                Xóa bộ lọc
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
