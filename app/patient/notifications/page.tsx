'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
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
  Clock,
  FileCheck2,
  ShieldPlus,
  LayoutGrid,
  ChevronDown,
  ChevronUp,
  Activity,
} from 'lucide-react';
import PatientSidebar from '@/app/patient/Sidebar';
import PatientAccount from '@/components/PatientAccount';
import NotificationBell from '@/components/NotificationBell';
import {
  markNotificationAsRead,
  markAllNotificationsAsRead,
} from '@/app/actions/notifications';
import {
  NOTIFICATIONS_REFRESH_EVENT,
  notifyNotificationsUpdated,
} from '@/lib/notifications-client';
import {
  getPatientNotificationsPageData,
  type PatientHealthOverview,
  type PatientNotificationItem,
} from './actions';

type CategoryKey =
  | 'all'
  | 'FOLLOW_UP'
  | 'APPOINTMENT'
  | 'CLINICAL'
  | 'PRESCRIPTION'
  | 'PAYMENT'
  | 'ALERT';

type OverviewTabKey = 'summary' | 'appointments' | 'followups' | 'clinical' | 'billing';

const EMPTY_OVERVIEW: PatientHealthOverview = {
  upcomingAppointments: [],
  upcomingFollowUps: [],
  recentClinicalItems: [],
  pendingInvoices: [],
  overdueInvoiceCount: 0,
  totalPendingAmount: 0,
  bhytSummary: {
    hasCard: false,
    cardNumber: '',
    groupLabel: '',
    coveragePercent: null,
    verificationStatus: 'NONE',
  },
};

function getCategoryForType(type: string): Exclude<CategoryKey, 'all'> | 'OTHER' {
  switch (type) {
    case 'FOLLOW_UP':
      return 'FOLLOW_UP';
    case 'APPOINTMENT':
      return 'APPOINTMENT';
    case 'LAB':
    case 'TEST':
    case 'SUCCESS':
      return 'CLINICAL';
    case 'PRESCRIPTION':
      return 'PRESCRIPTION';
    case 'PAYMENT':
      return 'PAYMENT';
    case 'WARNING':
    case 'DANGER':
      return 'ALERT';
    default:
      return 'OTHER';
  }
}

function getNotificationMeta(type: string) {
  switch (type) {
    case 'FOLLOW_UP':
      return {
        label: 'Lịch tái khám',
        badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
        iconBoxClass: 'bg-orange-50 text-orange-600 border-orange-100',
        Icon: CalendarClock,
      };
    case 'APPOINTMENT':
      return {
        label: 'Lịch hẹn',
        badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
        iconBoxClass: 'bg-blue-50 text-blue-600 border-blue-100',
        Icon: CalendarCheck,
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
    case 'PAYMENT':
      return {
        label: 'Thanh toán',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        iconBoxClass: 'bg-emerald-50 text-emerald-600 border-emerald-100',
        Icon: CreditCard,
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
    case 'SUCCESS':
      return {
        label: 'Hồ sơ khám',
        badgeClass: 'bg-green-50 text-green-700 border-green-200',
        iconBoxClass: 'bg-green-50 text-green-600 border-green-100',
        Icon: FileCheck2,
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

export default function PatientNotificationsPage() {
  const router = useRouter();
  const [notifications, setNotifications] = useState<PatientNotificationItem[]>([]);
  const [overview, setOverview] = useState<PatientHealthOverview>(EMPTY_OVERVIEW);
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
        const res = await getPatientNotificationsPageData();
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
  const followUpNotifCount = notifications.filter((n) => n.type === 'FOLLOW_UP').length;
  const appointmentNotifCount = notifications.filter((n) => n.type === 'APPOINTMENT').length;
  const clinicalNotifCount = notifications.filter((n) => getCategoryForType(n.type) === 'CLINICAL').length;
  const prescriptionNotifCount = notifications.filter((n) => n.type === 'PRESCRIPTION').length;
  const paymentNotifCount = notifications.filter((n) => n.type === 'PAYMENT').length;
  const alertNotifCount = notifications.filter((n) => getCategoryForType(n.type) === 'ALERT').length;

  const totalOverviewItems =
    overview.upcomingAppointments.length +
    overview.upcomingFollowUps.length +
    overview.recentClinicalItems.length +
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

  const handleOpenNotification = async (notif: PatientNotificationItem) => {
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
    { key: 'FOLLOW_UP', label: 'Lịch tái khám', count: followUpNotifCount },
    { key: 'APPOINTMENT', label: 'Lịch hẹn', count: appointmentNotifCount },
    { key: 'CLINICAL', label: 'Xét nghiệm & Bệnh án', count: clinicalNotifCount },
    { key: 'PRESCRIPTION', label: 'Đơn thuốc', count: prescriptionNotifCount },
    { key: 'PAYMENT', label: 'Thanh toán', count: paymentNotifCount },
    { key: 'ALERT', label: 'Cảnh báo', count: alertNotifCount },
  ];

  const bhytStatusBadge =
    overview.bhytSummary.verificationStatus === 'VERIFIED'
      ? {
          label: `BHYT đã xác minh (${overview.bhytSummary.coveragePercent ?? 80}%)`,
          cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        }
      : overview.bhytSummary.verificationStatus === 'PENDING'
        ? {
            label: `BHYT chờ lễ tân xác minh (${overview.bhytSummary.coveragePercent ?? 80}%)`,
            cls: 'bg-amber-50 text-amber-700 border-amber-200',
          }
        : {
            label: 'Chưa liên kết thẻ BHYT',
            cls: 'bg-gray-100 text-gray-600 border-gray-200',
          };

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] font-sans text-gray-800">
      <PatientSidebar activePage="notifications" />

      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* TOP HEADER */}
        <header className="h-20 bg-white border-b border-gray-100 px-8 flex items-center justify-between shrink-0 sticky top-0 z-30">
          <div>
            <h1 className="text-xl font-black text-gray-900 leading-none mb-1 flex items-center gap-2">
              <Bell size={22} className="text-[#2563EB]" />
              Thông báo & Tổng quan lịch khám
            </h1>
            <p className="text-[13px] text-gray-500">
              Theo dõi tập trung lịch hẹn, lịch tái khám từ bác sĩ, kết quả xét nghiệm, đơn thuốc và viện phí
            </p>
          </div>

          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setReloadTick((tick) => tick + 1)}
              disabled={isLoading || isRefreshing}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50"
            >
              <RefreshCw size={14} className={isLoading || isRefreshing ? 'animate-spin' : ''} />
              Làm mới
            </button>
            <NotificationBell />
            <PatientAccount />
          </div>
        </header>

        {/* SCROLLABLE BODY */}
        <div className="flex-1 overflow-y-auto p-6 sm:p-8 custom-scrollbar">
          <div className="max-w-6xl mx-auto space-y-6 pb-10">

            {/* 4 THẺ TỔNG QUAN TƯƠNG TÁC */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <button
                type="button"
                onClick={() => handleSelectOverviewCard('appointments')}
                className={`text-left bg-white rounded-2xl border p-4 shadow-sm transition-all hover:shadow-md ${
                  isOverviewOpen && overviewTab === 'appointments'
                    ? 'border-blue-500 ring-2 ring-blue-500/15'
                    : 'border-gray-200/80 hover:border-blue-200'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#2563EB] flex items-center justify-center">
                    <CalendarCheck size={19} />
                  </div>
                  <span className="text-[11px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">
                    Đã đặt
                  </span>
                </div>
                <p className="text-xs font-medium text-gray-500">Lịch hẹn sắp tới</p>
                <div className="flex items-baseline justify-between mt-0.5">
                  <p className="text-2xl font-black text-gray-900">{overview.upcomingAppointments.length}</p>
                  <span className="text-xs font-semibold text-[#2563EB]">Xem lịch →</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleSelectOverviewCard('followups')}
                className={`text-left bg-white rounded-2xl border p-4 shadow-sm transition-all hover:shadow-md ${
                  isOverviewOpen && overviewTab === 'followups'
                    ? 'border-orange-500 ring-2 ring-orange-500/15'
                    : 'border-gray-200/80 hover:border-orange-200'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="w-10 h-10 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center">
                    <CalendarClock size={19} />
                  </div>
                  <span className="text-[11px] font-bold text-orange-700 bg-orange-50 px-2 py-0.5 rounded-full">
                    Bác sĩ hẹn
                  </span>
                </div>
                <p className="text-xs font-medium text-gray-500">Lịch tái khám sắp tới</p>
                <div className="flex items-baseline justify-between mt-0.5">
                  <p className="text-2xl font-black text-orange-600">{overview.upcomingFollowUps.length}</p>
                  <span className="text-xs font-semibold text-orange-600">Chi tiết →</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleSelectOverviewCard('clinical')}
                className={`text-left bg-white rounded-2xl border p-4 shadow-sm transition-all hover:shadow-md ${
                  isOverviewOpen && overviewTab === 'clinical'
                    ? 'border-teal-500 ring-2 ring-teal-500/15'
                    : 'border-gray-200/80 hover:border-teal-200'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center">
                    <Activity size={19} />
                  </div>
                  <span className="text-[11px] font-bold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-full">
                    Gần đây
                  </span>
                </div>
                <p className="text-xs font-medium text-gray-500">Xét nghiệm & Đơn thuốc</p>
                <div className="flex items-baseline justify-between mt-0.5">
                  <p className="text-2xl font-black text-teal-600">{overview.recentClinicalItems.length}</p>
                  <span className="text-xs font-semibold text-teal-600">Xem kết quả →</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleSelectOverviewCard('billing')}
                className={`text-left bg-white rounded-2xl border p-4 shadow-sm transition-all hover:shadow-md ${
                  isOverviewOpen && overviewTab === 'billing'
                    ? 'border-emerald-500 ring-2 ring-emerald-500/15'
                    : 'border-gray-200/80 hover:border-emerald-200'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                    <CreditCard size={19} />
                  </div>
                  {overview.overdueInvoiceCount > 0 ? (
                    <span className="text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full">
                      {overview.overdueInvoiceCount} quá hạn
                    </span>
                  ) : (
                    <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                      Viện phí & BHYT
                    </span>
                  )}
                </div>
                <p className="text-xs font-medium text-gray-500">Hóa đơn cần thanh toán</p>
                <div className="flex items-baseline justify-between mt-0.5">
                  <p className="text-2xl font-black text-emerald-600">{overview.pendingInvoices.length}</p>
                  <span className="text-xs font-bold text-gray-600 truncate max-w-[130px]">
                    {overview.totalPendingAmount > 0
                      ? `${overview.totalPendingAmount.toLocaleString('vi-VN')} ₫`
                      : '0 ₫'}
                  </span>
                </div>
              </button>
            </div>

            {/* KHỐI TỔNG QUAN 4 MẢNG SỨC KHỎE & LỊCH TRÌNH GỌN GÀNG */}
            <section className="bg-white rounded-2xl border border-gray-200/80 shadow-sm overflow-hidden">
              <div className="px-5 py-3.5 border-b border-gray-100 bg-gray-50/70 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[#2563EB] text-white flex items-center justify-center">
                    <LayoutGrid size={16} />
                  </div>
                  <div>
                    <h2 className="text-sm font-black text-gray-900">
                      Tổng quan lịch khám & thông tin cần chú ý ({totalOverviewItems})
                    </h2>
                    <p className="text-xs text-gray-500">
                      Xem nhanh Lịch hẹn, Lịch tái khám, Kết quả XN/Đơn thuốc và Viện phí/BHYT trên một khung
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 bg-white border border-gray-200 rounded-xl p-1 overflow-x-auto">
                    {(
                      [
                        { key: 'summary', label: 'Tổng quan' },
                        { key: 'appointments', label: `Lịch hẹn (${overview.upcomingAppointments.length})` },
                        { key: 'followups', label: `Tái khám (${overview.upcomingFollowUps.length})` },
                        { key: 'clinical', label: `XN & Thuốc (${overview.recentClinicalItems.length})` },
                        { key: 'billing', label: `Viện phí (${overview.pendingInvoices.length})` },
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
                            : 'text-gray-600 hover:bg-gray-100'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsOverviewOpen((open) => !open)}
                    className="p-2 rounded-xl bg-white border border-gray-200 text-gray-500 hover:text-gray-800 hover:bg-gray-50 transition-colors"
                    title={isOverviewOpen ? 'Thu gọn tổng quan' : 'Mở rộng tổng quan'}
                  >
                    {isOverviewOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </button>
                </div>
              </div>

              {isOverviewOpen && (
                <div className="p-5">
                  {isLoading ? (
                    <div className="py-8 flex items-center justify-center gap-2.5 text-sm text-gray-400">
                      <div className="w-5 h-5 border-2 border-[#2563EB] border-t-transparent rounded-full animate-spin"></div>
                      Đang tải tổng quan sức khỏe...
                    </div>
                  ) : overviewTab === 'summary' ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* 1. Lịch hẹn sắp tới */}
                      <div className="rounded-xl border border-gray-200/80 bg-gray-50/40 p-4 flex flex-col">
                        <div className="flex items-center justify-between mb-3">
                          <h3 className="text-xs font-black text-gray-800 uppercase tracking-wider flex items-center gap-1.5">
                            <CalendarCheck size={15} className="text-[#2563EB]" />
                            Lịch hẹn sắp tới ({overview.upcomingAppointments.length})
                          </h3>
                          <Link
                            href="/patient/my-appointments"
                            className="text-xs font-bold text-[#2563EB] hover:underline inline-flex items-center gap-1"
                          >
                            Lịch hẹn của tôi <ArrowRight size={12} />
                          </Link>
                        </div>
                        {overview.upcomingAppointments.length > 0 ? (
                          <div className="space-y-2">
                            {overview.upcomingAppointments.slice(0, 3).map((apt) => (
                              <Link
                                key={apt.id}
                                href={apt.link}
                                className="flex items-center justify-between gap-2 bg-white border border-gray-100 rounded-lg px-3 py-2 hover:border-blue-200 transition-colors"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-gray-900 truncate">
                                    BS. {apt.doctorName}{' '}
                                    <span className="text-gray-400 font-semibold">({apt.specialty})</span>
                                  </p>
                                  <p className="text-[11px] text-gray-500">
                                    {apt.bookingTime} · {apt.bookingDate}
                                  </p>
                                </div>
                                <span className="shrink-0 px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-[11px] font-bold">
                                  {apt.status}
                                </span>
                              </Link>
                            ))}
                            {overview.upcomingAppointments.length > 3 && (
                              <button
                                type="button"
                                onClick={() => setOverviewTab('appointments')}
                                className="text-[11px] font-bold text-blue-600 hover:underline"
                              >
                                + Xem thêm {overview.upcomingAppointments.length - 3} lịch hẹn
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="py-4 text-center space-y-2">
                            <p className="text-xs text-gray-400">Chưa có lịch hẹn sắp tới.</p>
                            <Link
                              href="/patient/appointments"
                              className="inline-flex items-center gap-1 text-xs font-bold text-[#2563EB] hover:underline"
                            >
                              <CalendarDays size={12} /> Đặt lịch khám mới
                            </Link>
                          </div>
                        )}
                      </div>

                      {/* 2. Lịch tái khám bác sĩ hẹn */}
                      <div className="rounded-xl border border-gray-200/80 bg-gray-50/40 p-4 flex flex-col">
                        <div className="flex items-center justify-between mb-3">
                          <h3 className="text-xs font-black text-gray-800 uppercase tracking-wider flex items-center gap-1.5">
                            <CalendarClock size={15} className="text-orange-500" />
                            Lịch tái khám bác sĩ hẹn ({overview.upcomingFollowUps.length})
                          </h3>
                          <Link
                            href="/patient/appointments"
                            className="text-xs font-bold text-orange-600 hover:underline inline-flex items-center gap-1"
                          >
                            Đặt tái khám <ArrowRight size={12} />
                          </Link>
                        </div>
                        {overview.upcomingFollowUps.length > 0 ? (
                          <div className="space-y-2">
                            {overview.upcomingFollowUps.slice(0, 3).map((item) => (
                              <Link
                                key={item.key}
                                href={item.link}
                                className="flex items-center justify-between gap-2 bg-white border border-gray-100 rounded-lg px-3 py-2 hover:border-orange-200 transition-colors"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-gray-900 truncate">
                                    BS. {item.doctorName}
                                    {item.specialty ? (
                                      <span className="text-gray-400 font-semibold"> ({item.specialty})</span>
                                    ) : null}
                                  </p>
                                  <p className="text-[11px] text-gray-500 truncate">
                                    {item.followUpReason || (item.source === 'examination' ? 'Từ hồ sơ bệnh án' : 'Từ đơn thuốc')}
                                  </p>
                                </div>
                                <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-100 text-[11px] font-bold">
                                  <Clock size={11} />
                                  {item.followUpTime ? `${item.followUpTime} · ` : ''}
                                  {item.followUpDate}
                                </span>
                              </Link>
                            ))}
                            {overview.upcomingFollowUps.length > 3 && (
                              <button
                                type="button"
                                onClick={() => setOverviewTab('followups')}
                                className="text-[11px] font-bold text-orange-600 hover:underline"
                              >
                                + Xem thêm {overview.upcomingFollowUps.length - 3} lịch tái khám
                              </button>
                            )}
                          </div>
                        ) : (
                          <p className="text-xs text-gray-400 py-4 text-center">
                            Hiện chưa có lịch tái khám nào từ bác sĩ.
                          </p>
                        )}
                      </div>

                      {/* 3. Xét nghiệm & Đơn thuốc mới */}
                      <div className="rounded-xl border border-gray-200/80 bg-gray-50/40 p-4 flex flex-col">
                        <div className="flex items-center justify-between mb-3">
                          <h3 className="text-xs font-black text-gray-800 uppercase tracking-wider flex items-center gap-1.5">
                            <Activity size={15} className="text-teal-600" />
                            Kết quả XN & Đơn thuốc mới ({overview.recentClinicalItems.length})
                          </h3>
                          <Link
                            href="/patient/medical-record"
                            className="text-xs font-bold text-teal-600 hover:underline inline-flex items-center gap-1"
                          >
                            Hồ sơ bệnh án <ArrowRight size={12} />
                          </Link>
                        </div>
                        {overview.recentClinicalItems.length > 0 ? (
                          <div className="space-y-2">
                            {overview.recentClinicalItems.slice(0, 3).map((item) => (
                              <Link
                                key={item.key}
                                href={item.link}
                                className="flex items-center justify-between gap-2 bg-white border border-gray-100 rounded-lg px-3 py-2 hover:border-teal-200 transition-colors"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-gray-900 truncate">{item.title}</p>
                                  <p className="text-[11px] text-gray-500 truncate">
                                    {item.subtitle} · {item.dateOnly}
                                  </p>
                                </div>
                                <span
                                  className={`shrink-0 px-2 py-0.5 rounded text-[11px] font-bold ${
                                    item.kind === 'lab'
                                      ? 'bg-teal-50 text-teal-700'
                                      : 'bg-purple-50 text-purple-700'
                                  }`}
                                >
                                  {item.statusLabel}
                                </span>
                              </Link>
                            ))}
                            {overview.recentClinicalItems.length > 3 && (
                              <button
                                type="button"
                                onClick={() => setOverviewTab('clinical')}
                                className="text-[11px] font-bold text-teal-600 hover:underline"
                              >
                                + Xem thêm {overview.recentClinicalItems.length - 3} kết quả & đơn thuốc
                              </button>
                            )}
                          </div>
                        ) : (
                          <p className="text-xs text-gray-400 py-4 text-center">
                            Chưa có kết quả xét nghiệm hoặc đơn thuốc gần đây.
                          </p>
                        )}
                      </div>

                      {/* 4. Viện phí & BHYT */}
                      <div className="rounded-xl border border-gray-200/80 bg-gray-50/40 p-4 flex flex-col">
                        <div className="flex items-center justify-between mb-3">
                          <h3 className="text-xs font-black text-gray-800 uppercase tracking-wider flex items-center gap-1.5">
                            <CreditCard size={15} className="text-emerald-600" />
                            Viện phí & Bảo hiểm y tế ({overview.pendingInvoices.length})
                          </h3>
                          <Link
                            href="/patient/payments/invoices/pending"
                            className="text-xs font-bold text-emerald-600 hover:underline inline-flex items-center gap-1"
                          >
                            Thanh toán <ArrowRight size={12} />
                          </Link>
                        </div>

                        <Link
                          href="/patient/payments/insurance"
                          className={`mb-2 inline-flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border text-[11px] font-bold transition-opacity hover:opacity-90 ${bhytStatusBadge.cls}`}
                        >
                          <span className="inline-flex items-center gap-1.5 truncate">
                            <ShieldPlus size={13} className="shrink-0" />
                            {bhytStatusBadge.label}
                          </span>
                          <ArrowRight size={12} className="shrink-0" />
                        </Link>

                        {overview.pendingInvoices.length > 0 ? (
                          <div className="space-y-2">
                            {overview.pendingInvoices.slice(0, 2).map((inv) => (
                              <Link
                                key={inv.id}
                                href={inv.link}
                                className="flex items-center justify-between gap-2 bg-white border border-gray-100 rounded-lg px-3 py-2 hover:border-emerald-200 transition-colors"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-gray-900">{inv.invoiceCode}</p>
                                  <p className="text-[11px] text-gray-500">
                                    {inv.isAwaitingConfirmation ? (
                                      <span className="text-blue-600 font-bold">Chờ lễ tân xác nhận</span>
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
                            {overview.pendingInvoices.length > 2 && (
                              <button
                                type="button"
                                onClick={() => setOverviewTab('billing')}
                                className="text-[11px] font-bold text-emerald-600 hover:underline"
                              >
                                + Xem thêm {overview.pendingInvoices.length - 2} hóa đơn chờ thanh toán
                              </button>
                            )}
                          </div>
                        ) : (
                          <p className="text-xs text-gray-400 py-2 text-center">
                            Bạn không có hóa đơn nào cần thanh toán.
                          </p>
                        )}
                      </div>
                    </div>
                  ) : overviewTab === 'appointments' ? (
                    <div className="space-y-2">
                      {overview.upcomingAppointments.length > 0 ? (
                        overview.upcomingAppointments.map((apt) => (
                          <div
                            key={apt.id}
                            className="flex flex-wrap items-center justify-between gap-3 bg-gray-50/70 border border-gray-200/70 rounded-xl px-4 py-3"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-gray-900">
                                BS. {apt.doctorName}{' '}
                                <span className="text-xs text-gray-500 font-semibold">({apt.specialty})</span>
                              </p>
                              <p className="text-xs text-gray-500">
                                Mã lịch: <strong>{apt.appointmentCode}</strong> · {apt.bookingTime} ngày <strong>{apt.bookingDate}</strong> · {apt.status}
                              </p>
                            </div>
                            <Link
                              href={apt.link}
                              className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-bold hover:bg-blue-700 transition-colors inline-flex items-center gap-1"
                            >
                              Xem lịch hẹn <ArrowRight size={13} />
                            </Link>
                          </div>
                        ))
                      ) : (
                        <p className="text-sm text-gray-400 text-center py-6">
                          Bạn chưa có lịch hẹn sắp tới nào.
                        </p>
                      )}
                    </div>
                  ) : overviewTab === 'followups' ? (
                    <div className="space-y-2">
                      {overview.upcomingFollowUps.length > 0 ? (
                        overview.upcomingFollowUps.map((item) => (
                          <div
                            key={item.key}
                            className="flex flex-wrap items-center justify-between gap-3 bg-orange-50/40 border border-orange-200/70 rounded-xl px-4 py-3"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-bold text-gray-900">
                                  BS. {item.doctorName}
                                  {item.specialty ? (
                                    <span className="text-xs text-gray-500 font-semibold"> ({item.specialty})</span>
                                  ) : null}
                                </p>
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-orange-100 text-orange-800 text-xs font-black">
                                  <Clock size={12} />
                                  {item.followUpTime ? `${item.followUpTime} · ` : ''}
                                  {item.followUpDate}
                                </span>
                              </div>
                              <p className="text-xs text-gray-600 mt-0.5">
                                {item.followUpReason || (item.source === 'examination' ? 'Chỉ định từ hồ sơ bệnh án' : 'Chỉ định từ đơn thuốc')}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <Link
                                href={item.link}
                                className="px-3 py-1.5 rounded-lg bg-white border border-orange-200 text-orange-700 text-xs font-bold hover:bg-orange-50 transition-colors"
                              >
                                Xem chi tiết
                              </Link>
                              <Link
                                href="/patient/appointments"
                                className="px-3.5 py-1.5 rounded-lg bg-orange-600 text-white text-xs font-bold hover:bg-orange-700 transition-colors inline-flex items-center gap-1"
                              >
                                Đặt lịch tái khám <ArrowRight size={13} />
                              </Link>
                            </div>
                          </div>
                        ))
                      ) : (
                        <p className="text-sm text-gray-400 text-center py-6">
                          Chưa có lịch hẹn tái khám nào từ bác sĩ.
                        </p>
                      )}
                    </div>
                  ) : overviewTab === 'clinical' ? (
                    <div className="space-y-2">
                      {overview.recentClinicalItems.length > 0 ? (
                        overview.recentClinicalItems.map((item) => (
                          <div
                            key={item.key}
                            className="flex flex-wrap items-center justify-between gap-3 bg-gray-50/70 border border-gray-200/70 rounded-xl px-4 py-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    item.kind === 'lab'
                                      ? 'bg-teal-100 text-teal-800'
                                      : 'bg-purple-100 text-purple-800'
                                  }`}
                                >
                                  {item.kind === 'lab' ? 'Xét nghiệm' : 'Đơn thuốc'}
                                </span>
                                <p className="text-sm font-bold text-gray-900">{item.title}</p>
                              </div>
                              <p className="text-xs text-gray-500 mt-0.5">
                                {item.subtitle} · Ngày {item.dateOnly} · {item.statusLabel}
                              </p>
                            </div>
                            <Link
                              href={item.link}
                              className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-bold hover:bg-blue-700 transition-colors inline-flex items-center gap-1"
                            >
                              Xem chi tiết <ArrowRight size={13} />
                            </Link>
                          </div>
                        ))
                      ) : (
                        <p className="text-sm text-gray-400 text-center py-6">
                          Chưa có kết quả xét nghiệm hoặc đơn thuốc gần đây.
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div
                        className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border ${bhytStatusBadge.cls}`}
                      >
                        <div className="flex items-center gap-2 text-xs font-bold">
                          <ShieldPlus size={16} />
                          <span>
                            {bhytStatusBadge.label}
                            {overview.bhytSummary.cardNumber ? ` · Mã thẻ ${overview.bhytSummary.cardNumber}` : ''}
                          </span>
                        </div>
                        <Link
                          href="/patient/payments/insurance"
                          className="text-xs font-bold underline"
                        >
                          Quản lý BHYT →
                        </Link>
                      </div>

                      {overview.pendingInvoices.length > 0 ? (
                        overview.pendingInvoices.map((inv) => (
                          <div
                            key={inv.id}
                            className="flex flex-wrap items-center justify-between gap-3 bg-gray-50/70 border border-gray-200/70 rounded-xl px-4 py-3"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-gray-900">Hóa đơn {inv.invoiceCode}</p>
                              <p className="text-xs text-gray-500">
                                {inv.isAwaitingConfirmation ? (
                                  <span className="text-blue-600 font-bold">Chờ lễ tân xác nhận tại quầy</span>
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
                                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition-colors inline-flex items-center gap-1"
                              >
                                {inv.isAwaitingConfirmation ? 'Xem trạng thái' : 'Thanh toán'}{' '}
                                <ArrowRight size={13} />
                              </Link>
                            </div>
                          </div>
                        ))
                      ) : (
                        <p className="text-sm text-gray-400 text-center py-4">
                          Bạn không có hóa đơn nào cần thanh toán.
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

            {/* LỊCH SỬ THÔNG BÁO */}
            <section className="bg-white rounded-2xl border border-gray-200/80 shadow-sm overflow-hidden">
              <div className="p-5 border-b border-gray-100 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-base font-black text-gray-900">Lịch sử thông báo</h2>
                    {unreadCount > 0 && (
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-50 text-red-600 border border-red-100">
                        {unreadCount} chưa đọc
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative w-full sm:w-72">
                      <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Tìm kiếm thông báo, bác sĩ, mã phiếu..."
                        className="w-full pl-9 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs sm:text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                      />
                    </div>

                    <div className="inline-flex rounded-xl bg-gray-100 p-1">
                      <button
                        type="button"
                        onClick={() => setOnlyUnread(false)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                          !onlyUnread
                            ? 'bg-white text-gray-900 shadow-xs'
                            : 'text-gray-500 hover:text-gray-700'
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
                            : 'text-gray-500 hover:text-gray-700'
                        }`}
                      >
                        Chưa đọc ({unreadCount})
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleMarkAllAsRead}
                      disabled={unreadCount === 0 || isMarkingAll}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-50 text-[#2563EB] hover:bg-blue-100 rounded-xl text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <CheckCheck size={15} />
                      {isMarkingAll ? 'Đang xử lý...' : 'Đọc tất cả'}
                    </button>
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
                            : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                            isActive ? 'bg-white/20 text-white' : 'bg-gray-100 text-gray-600'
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
                <div className="py-16 flex flex-col items-center justify-center text-gray-400 gap-3">
                  <div className="w-8 h-8 border-4 border-[#2563EB] border-t-transparent rounded-full animate-spin"></div>
                  <p className="text-sm">Đang tải danh sách thông báo...</p>
                </div>
              ) : filteredNotifications.length > 0 ? (
                <div className="divide-y divide-gray-100">
                  {filteredNotifications.map((notif) => {
                    const meta = getNotificationMeta(notif.type);
                    const IconComponent = meta.Icon;
                    return (
                      <div
                        key={notif.id}
                        className={`p-5 transition-colors flex flex-col sm:flex-row sm:items-start gap-4 ${
                          notif.isRead ? 'bg-white hover:bg-gray-50/70' : 'bg-blue-50/35 hover:bg-blue-50/60'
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
                            <span className="text-xs text-gray-400 ml-auto">
                              {new Date(notif.createdAt).toLocaleString('vi-VN')}
                            </span>
                          </div>

                          <h3
                            className={`text-sm sm:text-[15px] leading-snug ${
                              notif.isRead ? 'font-semibold text-gray-700' : 'font-black text-gray-900'
                            }`}
                          >
                            {notif.title}
                          </h3>
                          <p className="text-sm text-gray-600 mt-1 leading-relaxed break-words">
                            {notif.message}
                          </p>

                          <div className="mt-3 flex flex-wrap items-center gap-3">
                            {notif.link && (
                              <button
                                type="button"
                                onClick={() => handleOpenNotification(notif)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white border border-blue-200 text-[#2563EB] hover:bg-blue-50 text-xs font-bold transition-colors shadow-xs"
                              >
                                Xem chi tiết <ArrowRight size={13} />
                              </button>
                            )}
                            {!notif.isRead && (
                              <button
                                type="button"
                                onClick={() => handleMarkOneAsRead(notif.id)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold text-gray-500 hover:text-gray-800 hover:bg-gray-100 transition-colors"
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
                  <div className="w-16 h-16 rounded-full bg-gray-50 border border-gray-100 flex items-center justify-center mx-auto mb-4 text-gray-300">
                    <Bell size={28} />
                  </div>
                  <h3 className="text-base font-bold text-gray-900 mb-1">
                    {onlyUnread || category !== 'all' || searchQuery.trim()
                      ? 'Không có thông báo phù hợp với bộ lọc'
                      : 'Bạn chưa có thông báo nào'}
                  </h3>
                  <p className="text-sm text-gray-500 max-w-md mx-auto">
                    {onlyUnread || category !== 'all' || searchQuery.trim()
                      ? 'Thử chọn danh mục khác hoặc xóa từ khóa tìm kiếm để xem toàn bộ thông báo.'
                      : 'Mọi thông báo về lịch hẹn, lịch tái khám từ bác sĩ, kết quả xét nghiệm, đơn thuốc và hóa đơn sẽ hiển thị tại đây.'}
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
        </div>
      </main>
    </div>
  );
}
