'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  CalendarDays,
  CalendarClock,
  FileText,
  Pill,
  TestTube,
  Bell,
  LogOut,
  Search,
  User,
  Wallet,
  HeartPulse,
  ArrowRight,
  Clock,
  Stethoscope,
  Loader2,
  CheckCircle2
} from 'lucide-react';

import { getPatientDashboardData } from '@/app/patient/dashboard/actions';
import PatientSidebar from '@/app/patient/Sidebar';
import { performLogout } from '@/lib/auth-client';
import PatientAccount from '@/components/PatientAccount';
import PatientAvatar from '@/components/PatientAvatar';
import NotificationBell from '@/components/NotificationBell';
import { markNotificationAsRead } from '@/app/actions/notifications';
import { notifyNotificationsUpdated } from '@/lib/notifications-client';

export default function PatientDashboard() {
  const router = useRouter();

  // States quản lý dữ liệu
  const [data, setData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const fetchData = async () => {
      const res = await getPatientDashboardData();
      if (res.success) {
        setData(res.data);
        if ((res.data?.newlyMarkedOverdueCount ?? 0) > 0) {
          notifyNotificationsUpdated();
        }
      } else {
        // Nếu lỗi (chưa đăng nhập), đẩy về trang login
        router.push('/login');
      }
      setIsLoading(false);
    };
    fetchData();
  }, [router]);

  const handleLogout = async () => {
    await performLogout('/login');
  };

  const getStatusStyle = (status: string) => {
    if (status === 'ĐÃ XÁC NHẬN') return 'bg-green-50 text-green-600 border-green-100';
    if (status === 'CHỜ XÁC NHẬN') return 'bg-yellow-50 text-yellow-600 border-yellow-100';
    if (status === 'HOÀN THÀNH') return 'bg-blue-50 text-blue-600 border-blue-100';
    if (status === 'QUÁ HẠN' || status === 'Quá hạn') return 'bg-orange-50 text-orange-600 border-orange-200';
    if (status === 'ĐÃ HỦY' || status === 'Đã hủy') return 'bg-red-50 text-red-600 border-red-100';
    return 'bg-gray-50 text-gray-600 border-gray-100';
  };

  // Màn hình chờ trong lúc fetch dữ liệu từ TiDB
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC]">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="w-10 h-10 text-blue-600 animate-spin" />
          <p className="font-medium text-gray-500">Đang tải dữ liệu y tế của bạn...</p>
        </div>
      </div>
    );
  }

  // Fallback nếu không có dữ liệu
  if (!data) return null;

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] font-sans text-gray-800 overflow-hidden">

      {/* ==========================================
          1. SIDEBAR
      ========================================== */}
      <PatientSidebar activePage="dashboard" />

      {/* ==========================================
          2. MAIN CONTENT AREA
      ========================================== */}
      <main className="flex-1 flex flex-col h-screen overflow-hidden">

        {/* TOP HEADER */}
        <header className="h-20 bg-white/80 backdrop-blur-md border-b border-gray-200 flex items-center justify-between px-8 shrink-0 z-30">
          <div className="relative w-96 hidden md:block">
            <input type="text" placeholder="Tìm kiếm bác sĩ, dịch vụ, thuốc..." className="w-full pl-11 pr-4 py-2.5 bg-gray-100 border-none rounded-full text-sm focus:ring-2 focus:ring-[#2563EB] outline-none transition-all font-medium text-gray-700" />
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
          </div>
          <div className="flex items-center gap-5 ml-auto">
            {/* Nút chuông thông báo và bảng danh sách thông báo */}
            <NotificationBell />
            <button
              type="button"
              onClick={handleLogout}
              className="text-xs text-red-500 hover:text-red-700 font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <LogOut size={12} /> Đăng xuất
            </button>
            <PatientAccount fullName={data.user.fullName} href="/landing" />
          </div>
        </header>

        {/* SCROLLABLE CONTENT */}
        <div className="flex-1 overflow-y-auto p-4 md:p-8 animate-in fade-in duration-500">

          {/* USER INFO HEADER */}
          <div className="bg-gradient-to-r from-blue-600 to-blue-800 rounded-3xl p-8 mb-6 text-white shadow-lg relative overflow-hidden flex items-center justify-center text-center">
            <div className="absolute top-0 right-0 opacity-10">
              <HeartPulse size={150} />
            </div>
            <div className="relative z-10 flex flex-col items-center">
              <Link
                href="/landing"
                prefetch={false}
                title="Về trang chủ MediCare"
                aria-label="Về trang chủ MediCare"
                className="mb-4 rounded-full transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
              >
                <PatientAvatar fullName={data.user.fullName} size="md" />
              </Link>
              <h1 className="text-3xl font-bold mb-1">Dashboard Bệnh Nhân</h1>
              <p className="text-blue-100 text-lg">{data.user.fullName}</p>
            </div>
          </div>

          {/* THÔNG BÁO NỔI BẬT TỪ BÁC SĨ KHI ĐÃ CÓ KẾT QUẢ XÉT NGHIỆM & KÊ ĐƠN THUỐC */}
          {(() => {
            const hasEvaluatedLab = (data.labTests || []).some(
              (t: any) => t.statusType === 'evaluated' || t.statusType === 'has_result' || t.statusType === 'COMPLETED'
            );
            const hasPublishedPrescription = Boolean(data.prescription && data.prescription.items?.length > 0);
            const latestDoctorNotif =
              (data.notifications || []).find((n: any) => n.type === 'PRESCRIPTION') ||
              (data.notifications || []).find((n: any) => n.type === 'LAB');
            if (!hasPublishedPrescription || !hasEvaluatedLab) return null;
            const doctorName = (data.prescription?.doctor?.fullName || 'Bác sĩ').replace(/^BS\.?\s*/i, '').trim();
            return (
              <div className="mb-6 rounded-3xl border border-blue-200 bg-gradient-to-r from-blue-50 via-indigo-50 to-purple-50 p-5 sm:p-6 shadow-sm">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-[#2563EB] text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-200">
                      <Stethoscope size={24} />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-600 text-white">
                          <CheckCircle2 size={12} /> Thông báo từ BS. {doctorName}
                        </span>
                        <span className="text-xs font-semibold text-gray-500">
                          {new Date(data.prescription.createdAt).toLocaleString('vi-VN')}
                        </span>
                      </div>
                      <h2 className="text-base sm:text-lg font-extrabold text-gray-900">
                        BS. {doctorName} đã hoàn tất kết quả xét nghiệm và kê đơn thuốc ({data.prescription.code})
                      </h2>
                      <p className="text-sm text-gray-600 mt-1">
                        {latestDoctorNotif?.message ||
                          `Đơn thuốc gồm ${data.prescription.items.length} loại thuốc${data.prescription.diagnosis ? ` cho chẩn đoán: ${data.prescription.diagnosis}` : ''}. Vui lòng xem chi tiết kết quả xét nghiệm và hướng dẫn sử dụng thuốc.`}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <Link
                      href={`/patient/prescriptions/${data.prescription.id}`}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2563EB] text-white text-sm font-bold hover:bg-blue-700 transition shadow-sm"
                    >
                      <Pill size={16} /> Xem đơn thuốc
                    </Link>
                    <Link
                      href="/patient/test-results"
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-blue-200 text-[#2563EB] text-sm font-bold hover:bg-blue-50 transition"
                    >
                      <TestTube size={16} /> Kết quả xét nghiệm
                    </Link>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* ROW 1: 3 Columns */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">

            {/* LỊCH KHÁM SẮP TỚI */}
            <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden flex flex-col h-full hover:shadow-md transition-shadow">
              <div className="p-5 border-b border-gray-50 flex items-center gap-3">
                <div className="p-2 bg-blue-50 text-blue-600 rounded-lg"><CalendarDays size={20} /></div>
                <h3 className="font-bold text-gray-900">Lịch khám sắp tới</h3>
              </div>
              <div className="p-5 flex-1 flex flex-col gap-4">
                {data.appointments.length > 0 ? data.appointments.map((apt: any) => (
                    <div key={apt.id} className="border border-gray-100 rounded-2xl p-4 hover:shadow-md transition group bg-white">
                      <div className="flex justify-between items-start mb-3">
                        <div className="flex items-center gap-2">
                          <CalendarDays size={16} className="text-blue-500" />
                          <span className="font-bold text-gray-800">{apt.bookingDate}</span>
                        </div>
                        <span className={`px-2 py-1 rounded text-xs font-bold ${getStatusStyle(apt.status)}`}>{apt.status}</span>
                      </div>
                      <div className="flex items-center gap-2 mb-2 text-sm text-gray-600">
                        <Clock size={16} className="text-gray-400 group-hover:text-blue-500 transition-colors" /> <span>{apt.bookingTime}</span>
                      </div>
                      <div className="flex items-center gap-2 mb-2 text-sm text-gray-600">
                        <Stethoscope size={16} className="text-gray-400 group-hover:text-blue-500 transition-colors" /> <span>BS. {apt.doctor?.fullName || 'Chưa xếp'}</span>
                      </div>
                      <div className="flex items-center gap-2 text-sm text-gray-600">
                        <LayoutDashboard size={16} className="text-gray-400 group-hover:text-blue-500 transition-colors" /> <span>Phòng: {apt.room || 'Chưa xếp'}</span>
                      </div>
                    </div>
                )) : (
                  <p className="text-sm text-gray-500 text-center py-4">Chưa có lịch khám sắp tới</p>
                )}
                <Link href="/patient/appointments" className="mt-auto block text-center py-3 w-full bg-blue-50 text-blue-600 rounded-xl font-bold text-sm hover:bg-blue-600 hover:text-white transition">Xem chi tiết lịch</Link>
              </div>
            </div>

            {/* THÔNG BÁO */}
            <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden flex flex-col h-full hover:shadow-md transition-shadow">
              <div className="p-5 border-b border-gray-50 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-amber-50 text-amber-500 rounded-lg"><Bell size={20} /></div>
                  <h3 className="font-bold text-gray-900">Thông báo</h3>
                </div>
                {(data.notifications || []).filter((n: any) => !n.isRead).length > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-50 text-red-600 border border-red-100">
                    {(data.notifications || []).filter((n: any) => !n.isRead).length} mới
                  </span>
                )}
              </div>
              <div className="p-5 flex-1 flex flex-col gap-3">
                {data.notifications && data.notifications.length > 0 ? data.notifications.map((notif: any) => {
                  const iconBox =
                    notif.type === 'PRESCRIPTION'
                      ? 'bg-purple-50 text-purple-600'
                      : notif.type === 'LAB'
                        ? 'bg-teal-50 text-teal-600'
                        : notif.type === 'APPOINTMENT'
                          ? 'bg-blue-50 text-blue-600'
                          : notif.type === 'FOLLOW_UP'
                            ? 'bg-orange-50 text-orange-600'
                            : notif.type === 'PAYMENT'
                              ? 'bg-emerald-50 text-emerald-600'
                              : 'bg-amber-50 text-amber-600';
                  const NotifIcon =
                    notif.type === 'PRESCRIPTION'
                      ? Pill
                      : notif.type === 'LAB'
                        ? TestTube
                        : notif.type === 'APPOINTMENT'
                          ? CalendarDays
                          : notif.type === 'FOLLOW_UP'
                            ? CalendarClock
                            : notif.type === 'PAYMENT'
                              ? Wallet
                              : Bell;
                  return (
                    <div
                      key={notif.id}
                      onClick={async () => {
                        // Đánh dấu đã đọc và chuyển trang nếu thông báo có link
                        if (!notif.isRead) {
                          setData((prev: any) => ({
                            ...prev,
                            notifications: prev.notifications.map((n: any) =>
                              n.id === notif.id ? { ...n, isRead: true } : n
                            ),
                          }));
                          await markNotificationAsRead(notif.id);
                          notifyNotificationsUpdated();
                        }
                        if (notif.link) {
                          router.push(notif.link);
                        }
                      }}
                      className={`flex gap-3 items-start border-b border-gray-50 pb-3 last:border-0 hover:bg-gray-50 p-2 rounded-xl transition-colors cursor-pointer ${!notif.isRead ? 'bg-blue-50/30' : ''
                        }`}
                    >
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${iconBox}`}>
                        <NotifIcon size={15} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className={`text-sm truncate ${notif.isRead ? 'text-gray-600 font-medium' : 'text-gray-900 font-bold'}`}>{notif.title}</p>
                          {!notif.isRead && <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />}
                        </div>
                        <p className="text-xs text-gray-500 line-clamp-2 mt-0.5">{notif.message}</p>
                        <p className="text-[10px] text-gray-400 mt-1">{new Date(notif.createdAt).toLocaleString('vi-VN')}</p>
                      </div>
                    </div>
                  );
                }) : (
                  <p className="text-sm text-gray-500 text-center py-4">Không có thông báo mới</p>
                )}
                {/* Chuyển tới trang Thông báo riêng của bệnh nhân */}
                <Link
                  href="/patient/notifications"
                  className="mt-auto block text-center py-3 w-full border border-gray-200 text-gray-600 rounded-xl font-bold text-sm hover:bg-gray-50 transition"
                >
                  Xem tất cả
                </Link>
              </div>
            </div>

            {/* HỒ SƠ SỨC KHỎE */}
            <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden flex flex-col h-full hover:shadow-md transition-shadow">
              <div className="p-5 border-b border-gray-50 flex items-center gap-3">
                <div className="p-2 bg-green-50 text-green-600 rounded-lg"><User size={20} /></div>
                <h3 className="font-bold text-gray-900">Hồ sơ sức khỏe</h3>
              </div>
              <div className="p-5 flex-1 flex flex-col gap-4">
                <div className="bg-gradient-to-br from-green-50 to-green-100/50 p-4 rounded-xl border border-green-100/50 text-sm">
                  <div className="flex justify-between mb-2">
                    <span className="text-gray-500">Mã bệnh nhân:</span>
                    <span className="font-bold text-green-700">{data.user.patientProfile?.patientCode || 'N/A'}</span>
                  </div>
                  <div className="flex justify-between mb-2">
                    <span className="text-gray-500">BHYT:</span>
                    <span className="font-bold">{data.user.patientProfile?.bhyt || 'Chưa cập nhật'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500">SĐT:</span>
                    <span className="font-bold">{data.user.phone || 'Chưa cập nhật'}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 mt-2">
                  <div className="border border-gray-100 rounded-xl p-3 text-center bg-white shadow-sm">
                    <p className="text-xs text-gray-500 mb-1">Nhóm máu</p>
                    <p className="font-bold text-red-500 text-lg">{data.metric?.bloodType || '--'}</p>
                  </div>
                  <div className="border border-gray-100 rounded-xl p-3 text-center bg-white shadow-sm">
                    <p className="text-xs text-gray-500 mb-1">Huyết áp</p>
                    <p className="font-bold text-blue-500 text-lg">{data.metric?.bloodPressure || '--'}</p>
                  </div>
                  <div className="border border-gray-100 rounded-xl p-3 text-center bg-white shadow-sm">
                    <p className="text-xs text-gray-500 mb-1">Chiều cao</p>
                    <p className="font-bold text-gray-800 text-lg">{data.metric?.height || '--'} <span className="text-xs font-normal">cm</span></p>
                  </div>
                  <div className="border border-gray-100 rounded-xl p-3 text-center bg-white shadow-sm">
                    <p className="text-xs text-gray-500 mb-1">Cân nặng</p>
                    <p className="font-bold text-gray-800 text-lg">{data.metric?.weight || '--'} <span className="text-xs font-normal">kg</span></p>
                  </div>
                </div>
                <Link href="/patient/records" className="mt-auto block text-center py-3 w-full bg-green-50 text-green-600 rounded-xl font-bold text-sm hover:bg-green-600 hover:text-white transition">Chi tiết hồ sơ</Link>
              </div>
            </div>

          </div>

          {/* ROW 2: 3 Columns */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">

            {/* HỒ SƠ BỆNH ÁN GẦN ĐÂY */}
            <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden flex flex-col h-full hover:shadow-md transition-shadow">
              <div className="p-5 border-b border-gray-50 flex items-center gap-3">
                <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg"><FileText size={20} /></div>
                <h3 className="font-bold text-gray-900">Bệnh án gần đây</h3>
              </div>
              <div className="p-5 flex-1 flex flex-col gap-4">
                {data.medicalRecord ? (
                  <div className="bg-indigo-50/50 p-4 rounded-2xl border border-indigo-100 group hover:bg-indigo-50 transition-colors cursor-pointer">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-[10px] uppercase font-bold text-indigo-600 tracking-wider">Lần khám gần nhất</span>
                      <span className="text-xs text-gray-500">{new Date(data.medicalRecord.createdAt).toLocaleDateString('vi-VN')}</span>
                    </div>
                    <p className="font-bold text-gray-900 mb-2 line-clamp-2 leading-relaxed">{data.medicalRecord.diagnosis}</p>
                    <div className="flex items-center gap-2 mt-4 pt-4 border-t border-indigo-100/50">
                      <div className="w-8 h-8 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-600"><Stethoscope size={14} /></div>
                      <div>
                        <p className="text-xs text-gray-500">Bác sĩ điều trị</p>
                        <p className="text-sm font-bold text-gray-800">BS. {data.medicalRecord.doctor?.fullName}</p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-gray-500 text-center py-4">Chưa có hồ sơ bệnh án</p>
                )}
                <Link href="/patient/records" className="mt-auto block text-center py-3 w-full bg-indigo-50 text-indigo-600 rounded-xl font-bold text-sm hover:bg-indigo-600 hover:text-white transition">Xem bệnh án</Link>
              </div>
            </div>

            {/* ĐƠN THUỐC ĐANG SỬ DỤNG */}
            <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden flex flex-col h-full hover:shadow-md transition-shadow">
              <div className="p-5 border-b border-gray-50 flex items-center gap-3">
                <div className="p-2 bg-purple-50 text-purple-600 rounded-lg"><Pill size={20} /></div>
                <h3 className="font-bold text-gray-900">Đơn thuốc sử dụng</h3>
              </div>
              <div className="p-5 flex-1 flex flex-col gap-3">
                {data.prescription?.items?.length > 0 ? (
                  <div className="space-y-3">
                    {data.prescription.items.slice(0, 3).map((item: any) => (
                      <div key={item.id} className="flex items-center gap-3 border-b border-gray-50 pb-3 last:border-0 hover:bg-gray-50 p-2 rounded-lg transition-colors cursor-pointer group">
                        <div className="w-10 h-10 bg-purple-50 text-purple-500 rounded-lg flex items-center justify-center shrink-0 group-hover:bg-purple-100 group-hover:scale-110 transition-all"><Pill size={16} /></div>
                        <div className="flex-1 min-w-0">
                          <p className="font-bold text-gray-900 text-sm truncate">{item.medicationName}</p>
                          <p className="text-xs text-gray-500 truncate mt-1">{item.dosage} • {item.instructions}</p>
                        </div>
                      </div>
                    ))}
                    {data.prescription.items.length > 3 && <p className="text-xs text-center text-gray-400 pt-1">+ {data.prescription.items.length - 3} thuốc khác</p>}
                  </div>
                ) : (
                  <p className="text-sm text-gray-500 text-center py-4">Không có đơn thuốc nào</p>
                )}
                <Link href="/patient/prescriptions" className="mt-auto block text-center py-3 w-full bg-purple-50 text-purple-600 rounded-xl font-bold text-sm hover:bg-purple-600 hover:text-white transition">Xem đơn thuốc</Link>
              </div>
            </div>

            {/* KẾT QUẢ XÉT NGHIỆM */}
            <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden flex flex-col h-full hover:shadow-md transition-shadow">
              <div className="p-5 border-b border-gray-50 flex items-center gap-3">
                <div className="p-2 bg-teal-50 text-teal-600 rounded-lg"><TestTube size={20} /></div>
                <h3 className="font-bold text-gray-900">Kết quả xét nghiệm</h3>
              </div>
              <div className="p-5 flex-1 flex flex-col gap-3">
                {data.labTests?.length > 0 ? (
                  <div className="space-y-3">
                    {data.labTests.map((test: any) => {
                      const isPending = ['pending', 'PENDING', 'ordered', 'waiting', 'draft'].includes(test.statusType);
                      const isEvaluated = test.statusType === 'evaluated';
                      return (
                        <Link
                          href={`/patient/test-results/${test.id}`}
                          key={test.id}
                          className="flex items-center justify-between border-b border-gray-50 pb-3 last:border-0 hover:bg-gray-50 p-2 rounded-lg transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                            <div className="w-8 h-8 rounded-full bg-teal-50 text-teal-500 flex items-center justify-center shrink-0"><TestTube size={14} /></div>
                            <div className="flex-1 min-w-0">
                              <p className="font-bold text-sm text-gray-900 truncate" title={test.testName}>{test.testName}</p>
                              <p className="text-xs text-gray-500 mt-0.5">{new Date(test.date).toLocaleDateString('vi-VN')}</p>
                            </div>
                          </div>
                          <span className={`text-[10px] font-bold px-2 py-1 rounded-full shrink-0 ${isPending
                              ? 'bg-yellow-50 text-yellow-600 border border-yellow-100'
                              : isEvaluated
                                ? 'bg-green-50 text-green-700 border border-green-100'
                                : 'bg-teal-50 text-teal-600 border border-teal-100'
                            }`}>
                            {isPending ? 'Chờ KQ' : isEvaluated ? 'Đã đánh giá' : 'Đã có KQ'}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-sm text-gray-500 text-center py-4">Chưa có xét nghiệm nào</p>
                )}
                <Link href="/patient/test-results" className="mt-auto block text-center py-3 w-full bg-teal-50 text-teal-600 rounded-xl font-bold text-sm hover:bg-teal-600 hover:text-white transition">Xem kết quả</Link>
              </div>
            </div>

          </div>

          {/* ROW 3: THANH TOÁN / VIỆN PHÍ */}
          <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden flex flex-col hover:shadow-md transition-shadow">
            <div className="p-5 border-b border-gray-50 flex items-center gap-3">
              <div className="p-2 bg-rose-50 text-rose-500 rounded-lg"><Wallet size={20} /></div>
              <h3 className="font-bold text-gray-900">Thanh toán & Viện phí</h3>
            </div>
            <div className="p-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-center">

                <div className="col-span-1 md:col-span-2">
                  <h4 className="font-bold text-gray-800 mb-4 flex items-center gap-2"><FileText size={16} className="text-gray-400" /> Các hóa đơn gần đây</h4>
                  {data.invoices?.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {data.invoices.map((inv: any) => (
                        <div key={inv.id} className="flex justify-between items-center p-4 bg-gray-50 hover:bg-white hover:shadow-md transition-all rounded-xl border border-gray-100 cursor-pointer group">
                          <div>
                            <p className="font-bold text-sm text-gray-900 group-hover:text-rose-600 transition-colors">Hóa đơn: {inv.invoiceCode}</p>
                            <p className="text-xs text-gray-500 mt-1">{new Date(inv.createdAt).toLocaleDateString('vi-VN')}</p>
                          </div>
                          <div className="text-right">
                            <p className="font-black text-gray-900">{inv.finalAmount.toLocaleString('vi-VN')} ₫</p>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded mt-1 inline-block ${
                                inv.status === 'Chờ lễ tân xác nhận'
                                  ? 'bg-blue-50 text-blue-700'
                                  : inv.status === 'Quá hạn'
                                    ? 'bg-red-50 text-red-600'
                                    : inv.status === 'Chờ thanh toán' || inv.status === 'Chưa thanh toán'
                                      ? 'bg-orange-50 text-orange-600'
                                      : inv.status === 'Hủy' || inv.status === 'Đã hủy'
                                        ? 'bg-gray-100 text-gray-500'
                                        : 'bg-green-50 text-green-600'
                              }`}
                            >
                              {inv.status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="bg-gray-50 rounded-xl p-8 text-center">
                      <p className="text-sm text-gray-500">Chưa có hóa đơn nào</p>
                    </div>
                  )}
                </div>

                <div className="bg-gradient-to-br from-rose-50 to-orange-50 p-6 rounded-3xl border border-rose-100 flex flex-col items-center justify-center text-center h-full relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-4 opacity-10">
                    <Wallet size={80} />
                  </div>
                  <div className="relative z-10 w-full flex flex-col items-center">
                    <div className="w-16 h-16 bg-white rounded-full flex items-center justify-center shadow-sm mb-4 text-rose-500">
                      <Wallet size={24} />
                    </div>
                    <p className="text-sm font-bold text-gray-600 mb-1">Tổng nợ chưa thanh toán</p>
                    <p className="text-3xl font-black text-rose-600 mb-6 drop-shadow-sm">
                      {data.invoices?.filter((i: any) => ['Chờ thanh toán', 'Chưa thanh toán', 'Quá hạn', 'Chờ lễ tân xác nhận'].includes(i.status)).reduce((acc: number, cur: any) => acc + cur.finalAmount, 0).toLocaleString('vi-VN') || '0'} <span className="text-xl">₫</span>
                    </p>
                    <Link href="/patient/billing" className="w-full py-3.5 bg-rose-500 text-white rounded-xl font-bold text-sm hover:bg-rose-600 hover:shadow-lg hover:shadow-rose-500/30 transition-all active:scale-95 flex items-center justify-center gap-2">
                      Thanh toán ngay <ArrowRight size={16} />
                    </Link>
                    <p className="text-[10px] font-medium text-rose-600/70 mt-4">* Có hỗ trợ thanh toán qua BHYT</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

      </main>
    </div>
  );
}
