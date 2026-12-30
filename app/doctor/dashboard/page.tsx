'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  CalendarDays, CheckCircle2, Clock, Users, Activity,
  ArrowRight, Search, Bell, MoreVertical, FileText, Pill,
  Stethoscope, User, Calendar, Megaphone, Coffee, MapPin
} from 'lucide-react';
import DoctorSidebar from "@/app/doctor/Sidebar";
import DoctorAccount from "@/components/DoctorAccount";
import PatientAvatar from "@/components/PatientAvatar";
import { getDoctorDashboardData } from '@/app/doctor/dashboard/actions';
import { completeDoctorAppointment } from '@/app/doctor/today-appointments/actions';
import { notifyNotificationsUpdated } from '@/lib/notifications-client';
import { vietnamDateTime } from '@/lib/booking-utils';
import { getTimelineItemStatus, type TodayWorkTimelineItem } from '@/lib/doctor-schedule-timeline';

export default function DoctorDashboard() {
  const router = useRouter();
  const [dashboardData, setDashboardData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [completingId, setCompletingId] = useState<number | null>(null);
  const [nowMinutes, setNowMinutes] = useState<number>(() => vietnamDateTime().minutes);

  const fetchDashboard = async () => {
    try {
      const res = await getDoctorDashboardData();
      if (res.success && res.data) {
        setDashboardData(res.data);
        if (typeof res.data.currentTimeMinutes === 'number') {
          setNowMinutes(res.data.currentTimeMinutes);
        }
      } else {
        router.push('/login');
      }
    } catch (error) {
      console.error('Không thể tải dữ liệu dashboard bác sĩ:', error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
  }, [router]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMinutes(vietnamDateTime().minutes);
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  const handleCompleteExam = async (apt: any) => {
    if (!confirm(`Xác nhận kết thúc lượt khám cho bệnh nhân ${apt.patient.fullName}?`)) return;
    setCompletingId(apt.id);

    let res = await completeDoctorAppointment(apt.id, false);
    if (!res.success && (res as any).requiresConfirmation) {
      const proceed = confirm(res.message);
      if (proceed) {
        res = await completeDoctorAppointment(apt.id, true);
      } else {
        setCompletingId(null);
        return;
      }
    }

    if (res.success) {
      notifyNotificationsUpdated();
      await fetchDashboard();
    } else {
      alert(res.message || 'Không thể kết thúc khám.');
    }
    setCompletingId(null);
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC]">
        <div className="w-10 h-10 border-4 border-[#2563EB] border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!dashboardData) return null;

  const { doctor, stats, appointments } = dashboardData;
  const todayWorkTimeline: TodayWorkTimelineItem[] = dashboardData.todayWorkTimeline || [];
  const todayDateLabel: string = dashboardData.todayDateLabel || '';

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] font-sans text-gray-800">
      <DoctorSidebar activePage="dashboard" />

      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* HEADER CỐ ĐỊNH */}
        <header className="bg-white border-b border-gray-100 px-8 h-20 shrink-0 flex items-center justify-between sticky top-0 z-30">
          <div className="relative w-96">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
            <input
              type="text"
              placeholder="Tìm bệnh nhân, mã hồ sơ, lịch khám..."
              className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-full text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] transition-all"
            />
          </div>
          <DoctorAccount
            fullName={doctor.fullName}
            specialty={doctor.doctorProfile?.specialty?.name || doctor.doctorProfile?.department?.name || null}
            avatar={doctor.avatar}
          />
        </header>

        {/* NỘI DUNG SCROLL */}
        <div className="flex-1 overflow-y-auto p-8 custom-scrollbar">

          <div className="mb-8">
            <h1 className="text-2xl font-bold text-gray-900">Xin chào, BS. {doctor.fullName}!</h1>
            <p className="text-sm text-gray-500 mt-1">Chúc bạn một ngày làm việc hiệu quả.</p>
          </div>

          {/* 1. TOP STATS (5 CARDS) */}
          <div className="grid grid-cols-5 gap-4 mb-8">
            <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between">
              <div className="flex items-center gap-3 mb-2">
                <div className="w-10 h-10 bg-blue-50 text-[#2563EB] rounded-xl flex items-center justify-center shrink-0">
                  <CalendarDays size={20} />
                </div>
                <div>
                  <p className="text-[11px] font-bold text-gray-500 uppercase">Lịch khám hôm nay</p>
                </div>
              </div>
              <div>
                <div className="flex items-end gap-2">
                  <span className="text-3xl font-black text-gray-900">{stats.todayCount}</span>
                  <span className="text-sm text-gray-500 mb-1 font-medium">bệnh nhân</span>
                </div>
                <Link href="/doctor/appointments" className="text-xs font-bold text-[#2563EB] hover:underline flex items-center gap-1 mt-2">
                  Xem chi tiết <ArrowRight size={12} />
                </Link>
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between">
              <div className="flex items-center gap-3 mb-2">
                <div className="w-10 h-10 bg-green-50 text-green-600 rounded-xl flex items-center justify-center shrink-0">
                  <CheckCircle2 size={20} />
                </div>
                <div>
                  <p className="text-[11px] font-bold text-gray-500 uppercase">Đã khám</p>
                </div>
              </div>
              <div>
                <div className="flex items-end gap-2">
                  <span className="text-3xl font-black text-gray-900">{Math.floor(stats.todayCount * 0.66)}</span>
                  <span className="text-sm text-gray-500 mb-1 font-medium">bệnh nhân</span>
                </div>
                <p className="text-xs font-bold text-gray-400 mt-2">66.7%</p>
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between">
              <div className="flex items-center gap-3 mb-2">
                <div className="w-10 h-10 bg-orange-50 text-orange-500 rounded-xl flex items-center justify-center shrink-0">
                  <Clock size={20} />
                </div>
                <div>
                  <p className="text-[11px] font-bold text-gray-500 uppercase">Đang chờ khám</p>
                </div>
              </div>
              <div>
                <div className="flex items-end gap-2">
                  <span className="text-3xl font-black text-gray-900">{Math.floor(stats.todayCount * 0.22)}</span>
                  <span className="text-sm text-gray-500 mb-1 font-medium">bệnh nhân</span>
                </div>
                <p className="text-xs font-bold text-gray-400 mt-2">22.2%</p>
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between">
              <div className="flex items-center gap-3 mb-2">
                <div className="w-10 h-10 bg-purple-50 text-purple-600 rounded-xl flex items-center justify-center shrink-0">
                  <CalendarDays size={20} />
                </div>
                <div>
                  <p className="text-[11px] font-bold text-gray-500 uppercase">Chưa khám</p>
                </div>
              </div>
              <div>
                <div className="flex items-end gap-2">
                  <span className="text-3xl font-black text-gray-900">{Math.floor(stats.todayCount * 0.11)}</span>
                  <span className="text-sm text-gray-500 mb-1 font-medium">bệnh nhân</span>
                </div>
                <p className="text-xs font-bold text-gray-400 mt-2">11.1%</p>
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between">
              <div className="flex items-center gap-3 mb-2">
                <div className="w-10 h-10 bg-teal-50 text-teal-600 rounded-xl flex items-center justify-center shrink-0">
                  <Activity size={20} />
                </div>
                <div>
                  <p className="text-[11px] font-bold text-gray-500 uppercase">Tổng bệnh nhân</p>
                </div>
              </div>
              <div>
                <div className="flex items-end gap-2">
                  <span className="text-3xl font-black text-gray-900">{stats.totalPatients}</span>
                  <span className="text-xs text-gray-500 mb-1.5 font-medium block ml-1">(Tháng này)</span>
                </div>
                <p className="text-xs font-bold text-green-600 mt-2 flex items-center gap-1">↑ 12% <span className="text-gray-400 font-normal">so với tháng trước</span></p>
              </div>
            </div>
          </div>

          {/* 2. MIDDLE ROW (3 COLUMNS) */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 mb-6">

            {/* CỘT 1: LỊCH KHÁM HÔM NAY */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 flex flex-col h-[400px]">
              <div className="p-5 border-b border-gray-100 flex justify-between items-center shrink-0">
                <h2 className="font-bold text-base text-gray-900">Lịch khám hôm nay</h2>
                <Link href="/doctor/today-appointments" className="text-xs font-bold text-[#2563EB] hover:underline">Xem tất cả</Link>
              </div>
              <div className="flex-1 overflow-y-auto p-2 custom-scrollbar">
                <div className="space-y-1">
                  {appointments.slice(0, 5).map((apt: any) => {
                    const isCompleted = apt.status === 'HOÀN THÀNH';
                    const age = apt.patient.dob ? new Date().getFullYear() - parseInt(apt.patient.dob.split(apt.patient.dob.includes('/') ? '/' : '-')[apt.patient.dob.includes('/') ? 2 : 0]) : 24;
                    const gender = apt.patient.gender || 'Nam';
                    return (
                      <div key={apt.id} className="flex items-center justify-between p-2.5 rounded-xl hover:bg-gray-50 transition cursor-pointer gap-2">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span className="text-sm font-bold text-[#2563EB] w-10 shrink-0">{apt.bookingTime}</span>
                          <PatientAvatar fullName={apt.patient.fullName} size="xs" />
                          <div className="min-w-0 flex-1">
                            <h4 className="font-bold text-sm text-gray-900 truncate" title={apt.patient.fullName}>{apt.patient.fullName}</h4>
                            <p className="text-[11px] text-gray-500 mt-0.5 truncate">{age} tuổi • {gender}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <p className="text-[11px] text-gray-600 max-w-[80px] truncate" title={apt.reason || 'Khám tổng quát'}>{apt.reason || 'Khám tổng quát'}</p>
                          {isCompleted ? (
                            <span className="bg-green-50 text-green-700 px-2 py-1 rounded text-[10px] font-bold shrink-0">Đã khám</span>
                          ) : apt.status === 'ĐANG KHÁM' ? (
                            <button
                              type="button"
                              disabled={completingId === apt.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCompleteExam(apt);
                              }}
                              className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-2.5 py-1 rounded text-[10px] font-bold shrink-0 flex items-center gap-1 transition cursor-pointer"
                            >
                              <CheckCircle2 size={12} />
                              {completingId === apt.id ? 'Đang lưu...' : 'Kết thúc'}
                            </button>
                          ) : (
                            <span className="bg-blue-50 text-[#2563EB] px-2 py-1 rounded text-[10px] font-bold shrink-0">Chờ khám</span>
                          )}
                          <MoreVertical size={16} className="text-gray-400 cursor-pointer hover:text-gray-600 shrink-0" />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
              <div className="p-3 border-t border-gray-100 shrink-0 flex justify-center">
                <Link href="/doctor/today-appointments" className="text-xs font-bold text-[#2563EB] bg-blue-50 hover:bg-blue-100 px-4 py-2.5 rounded-lg transition-colors flex items-center gap-1 w-full justify-center">
                  Xem lịch đầy đủ <ArrowRight size={14} />
                </Link>
              </div>
            </div>

            {/* CỘT 2: LỊCH LÀM VIỆC HÔM NAY (TIMELINE THỰC TẾ) */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 flex flex-col h-[400px]">
              <div className="p-5 border-b border-gray-100 flex justify-between items-center shrink-0">
                <div>
                  <h2 className="font-bold text-base text-gray-900">Lịch làm việc hôm nay</h2>
                  {todayDateLabel && (
                    <p className="text-[11px] font-medium text-gray-400 mt-0.5">Ngày {todayDateLabel}</p>
                  )}
                </div>
                <Link href="/doctor/settings/schedule" className="text-xs font-bold text-[#2563EB] hover:underline">
                  Xem lịch tuần
                </Link>
              </div>
              <div className="flex-1 overflow-y-auto p-5 custom-scrollbar">
                {todayWorkTimeline.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-4 py-6">
                    <div className="w-12 h-12 rounded-2xl bg-gray-50 border border-gray-100 text-gray-400 flex items-center justify-center mb-3">
                      <CalendarDays size={22} />
                    </div>
                    <p className="text-sm font-bold text-gray-800">Hôm nay chưa có lịch trực</p>
                    <p className="text-xs text-gray-500 mt-1 max-w-[240px]">
                      Chưa có ca làm việc hoặc lịch hẹn nào được phân công cho ngày hôm nay.
                    </p>
                    <Link
                      href="/doctor/settings/schedule"
                      className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-[#2563EB] bg-blue-50 hover:bg-blue-100 px-3.5 py-2 rounded-lg transition-colors"
                    >
                      Xem lịch trực tuần này <ArrowRight size={13} />
                    </Link>
                  </div>
                ) : (
                  <div className="relative border-l border-gray-200 ml-3 space-y-5">
                    {todayWorkTimeline.map((item) => {
                      const liveStatus = getTimelineItemStatus(item.startMinutes, item.endMinutes, nowMinutes);
                      const isBreak = item.kind === 'break';
                      const isActive = liveStatus === 'active';
                      const isPast = liveStatus === 'past';

                      const dotClass = isActive
                        ? 'bg-[#2563EB] ring-4 ring-blue-100'
                        : isPast
                          ? isBreak
                            ? 'bg-gray-300 border-2 border-white'
                            : 'bg-emerald-500 border-2 border-white'
                          : 'bg-gray-300 border-2 border-white';

                      const cardClass = isBreak
                        ? isActive
                          ? 'bg-emerald-50 border-emerald-300'
                          : 'bg-emerald-50/60 border-emerald-200/80'
                        : isActive
                          ? 'bg-blue-50 border-blue-300 shadow-xs'
                          : isPast
                            ? 'bg-gray-50/90 border-gray-200'
                            : 'bg-blue-50/50 border-blue-200/80 hover:border-blue-300';

                      const iconColor = isBreak
                        ? 'text-emerald-600'
                        : isPast
                          ? 'text-gray-500'
                          : 'text-[#2563EB]';

                      const titleColor = isBreak
                        ? 'text-emerald-700'
                        : isPast
                          ? 'text-gray-700'
                          : 'text-[#2563EB]';

                      const statusBadge = isActive
                        ? { label: 'Đang diễn ra', className: 'bg-[#2563EB] text-white' }
                        : isPast
                          ? { label: 'Đã qua', className: 'bg-gray-200/80 text-gray-600' }
                          : { label: 'Sắp tới', className: 'bg-white text-[#2563EB] border border-blue-200' };

                      const cardContent = (
                        <div className={`flex-1 border rounded-xl p-3 flex items-start gap-3 transition-colors ${cardClass}`}>
                          {isBreak ? (
                            <Coffee size={18} className={`${iconColor} shrink-0 mt-0.5`} />
                          ) : (
                            <Stethoscope size={18} className={`${iconColor} shrink-0 mt-0.5`} />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <p className={`text-sm font-bold truncate ${titleColor}`}>{item.title}</p>
                              {!isBreak && (
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${statusBadge.className}`}>
                                  {statusBadge.label}
                                </span>
                              )}
                            </div>

                            {!isBreak && (
                              <p className="text-[11px] font-medium text-gray-600 mt-1">
                                {item.patientCount > 0 ? (
                                  <>
                                    <span className="font-bold text-gray-800">{item.patientCount} bệnh nhân</span>
                                    {item.completedCount > 0 && (
                                      <span className="text-emerald-600"> • Đã khám {item.completedCount}/{item.patientCount}</span>
                                    )}
                                  </>
                                ) : (
                                  <span>Chưa có bệnh nhân đặt ({item.slotCount} khung giờ)</span>
                                )}
                              </p>
                            )}

                            {item.room && (
                              <p className="text-[11px] text-gray-500 mt-1 flex items-center gap-1 truncate" title={item.room}>
                                <MapPin size={11} className="shrink-0 text-gray-400" />
                                <span className="truncate">{item.room}</span>
                              </p>
                            )}
                          </div>
                        </div>
                      );

                      return (
                        <div key={item.id} className="relative pl-5">
                          <div className={`absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full ${dotClass}`}></div>
                          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3 xl:flex-col xl:gap-1.5 2xl:flex-row 2xl:items-start 2xl:gap-3">
                            <span
                              className={`text-xs font-bold shrink-0 sm:w-24 xl:w-auto 2xl:w-24 sm:pt-1 xl:pt-0 2xl:pt-1 ${isActive ? 'text-[#2563EB]' : 'text-gray-500'}`}
                            >
                              {item.time}
                            </span>
                            {isBreak ? (
                              cardContent
                            ) : (
                              <Link href="/doctor/today-appointments" className="flex-1 min-w-0 block">
                                {cardContent}
                              </Link>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* CỘT 3: THỐNG KÊ KHÁM BỆNH */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 flex flex-col h-[400px]">
              <div className="p-5 border-b border-gray-100 flex justify-between items-center shrink-0">
                <h2 className="font-bold text-base text-gray-900">Thống kê khám bệnh</h2>
                <select className="text-[11px] font-bold border border-gray-200 rounded-lg px-2 py-1 bg-white outline-none cursor-pointer">
                  <option>Tháng 8/2026</option>
                  <option>Tháng 7/2026</option>
                </select>
              </div>
              <div className="flex-1 p-5 flex flex-col justify-between">
                {/* Giả lập biểu đồ SVG */}
                <div className="w-full relative min-h-[160px]">
                  <svg viewBox="0 0 400 150" className="w-full h-full preserve-aspect-ratio-none">
                    {/* Grid lines */}
                    <line x1="0" y1="30" x2="400" y2="30" stroke="#f3f4f6" strokeWidth="1" />
                    <line x1="0" y1="70" x2="400" y2="70" stroke="#f3f4f6" strokeWidth="1" />
                    <line x1="0" y1="110" x2="400" y2="110" stroke="#f3f4f6" strokeWidth="1" />

                    {/* Graph line */}
                    <path d="M 0 100 Q 50 80 100 60 T 200 40 T 300 20 T 400 50" fill="none" stroke="#2563EB" strokeWidth="3" strokeLinecap="round" />

                    {/* Area under line */}
                    <path d="M 0 100 Q 50 80 100 60 T 200 40 T 300 20 T 400 50 L 400 150 L 0 150 Z" fill="url(#blue-gradient)" opacity="0.1" />

                    {/* Data points */}
                    <circle cx="0" cy="100" r="4" fill="#2563EB" stroke="white" strokeWidth="2" />
                    <circle cx="100" cy="60" r="4" fill="#2563EB" stroke="white" strokeWidth="2" />
                    <circle cx="200" cy="40" r="4" fill="#2563EB" stroke="white" strokeWidth="2" />
                    <circle cx="300" cy="20" r="4" fill="#2563EB" stroke="white" strokeWidth="2" />
                    <circle cx="400" cy="50" r="4" fill="#2563EB" stroke="white" strokeWidth="2" />

                    <defs>
                      <linearGradient id="blue-gradient" x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" stopColor="#2563EB" />
                        <stop offset="100%" stopColor="transparent" />
                      </linearGradient>
                    </defs>
                  </svg>
                  {/* Labels x-axis */}
                  <div className="absolute bottom-0 left-0 w-full flex justify-between text-[10px] text-gray-400 font-bold px-2">
                    <span>01/08</span>
                    <span>05/08</span>
                    <span>10/08</span>
                    <span>15/08</span>
                    <span>20/08</span>
                    <span>25/08</span>
                    <span>30/08</span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 mt-4">
                  <div className="border border-gray-100 bg-gray-50 rounded-xl p-3 text-center">
                    <p className="text-xl font-black text-[#2563EB]">{stats.totalPatients}</p>
                    <p className="text-[10px] text-gray-500 font-medium mt-1">Tổng lượt khám</p>
                  </div>
                  <div className="border border-gray-100 bg-gray-50 rounded-xl p-3 text-center">
                    <p className="text-xl font-black text-gray-900">21.7</p>
                    <p className="text-[10px] text-gray-500 font-medium mt-1">Trung bình/ngày</p>
                  </div>
                  <div className="border border-green-100 bg-green-50 rounded-xl p-3 text-center flex flex-col justify-center items-center">
                    <p className="text-lg font-black text-green-600">↑ 12%</p>
                    <p className="text-[9px] text-gray-500 font-medium mt-1 leading-tight">So với tháng trước</p>
                  </div>
                </div>
              </div>
            </div>

          </div>

          {/* 3. BOTTOM ROW (3 COLUMNS) */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">

            {/* CỘT 1: DANH SÁCH CHỜ KHÁM */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 flex flex-col h-[320px]">
              <div className="p-5 border-b border-gray-100 flex justify-between items-center shrink-0">
                <h2 className="font-bold text-base text-gray-900">Danh sách chờ khám</h2>
                <Link href="/doctor/appointments" className="text-xs font-bold text-[#2563EB] hover:underline">Xem tất cả</Link>
              </div>
              <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
                <div className="space-y-2">
                  {appointments.filter((a: any) => a.status !== 'HOÀN THÀNH').slice(0, 4).map((apt: any, i: number) => {
                    const age = apt.patient.dob ? new Date().getFullYear() - parseInt(apt.patient.dob.split(apt.patient.dob.includes('/') ? '/' : '-')[apt.patient.dob.includes('/') ? 2 : 0]) : 24;
                    const gender = apt.patient.gender || 'Nam';
                    return (
                      <div key={apt.id} className="flex items-center gap-2 p-2 rounded-lg hover:bg-gray-50 transition">
                        <span className="text-xs font-bold text-gray-400 w-4 shrink-0 text-center">{i + 1}</span>
                        <PatientAvatar fullName={apt.patient.fullName} size="xs" />
                        <div className="flex-1 min-w-0">
                          <h4 className="font-bold text-sm text-gray-900 truncate" title={apt.patient.fullName}>{apt.patient.fullName}</h4>
                          <p className="text-[11px] text-gray-500 truncate">{age} tuổi • {gender}</p>
                        </div>
                        <div className="text-right shrink-0 max-w-[120px]">
                          <p className="text-[11px] font-bold text-gray-700 truncate" title={apt.reason || 'Khám tổng quát'}>{apt.reason || 'Khám tổng quát'}</p>
                          <p className="text-[10px] text-gray-400 flex items-center gap-1 justify-end mt-0.5"><Clock size={10} /> {apt.bookingTime}</p>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
              <div className="p-4 border-t border-gray-100 shrink-0">
                <button className="w-full py-2.5 bg-blue-50 text-[#2563EB] rounded-xl font-bold text-sm hover:bg-blue-100 transition flex items-center justify-center gap-2">
                  <Megaphone size={16} /> Gọi bệnh nhân tiếp theo
                </button>
              </div>
            </div>

            {/* CỘT 2: HỒ SƠ BỆNH ÁN MỚI */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 flex flex-col h-[320px]">
              <div className="p-5 border-b border-gray-100 flex justify-between items-center shrink-0">
                <h2 className="font-bold text-base text-gray-900">Hồ sơ bệnh án mới</h2>
                <Link href="/doctor/records" className="text-xs font-bold text-[#2563EB] hover:underline">Xem tất cả</Link>
              </div>
              <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
                <div className="space-y-2">
                  {appointments.filter((a: any) => a.status === 'HOÀN THÀNH').slice(0, 4).map((apt: any) => (
                    <div key={apt.id} className="flex items-center justify-between p-2 rounded-lg hover:bg-gray-50 transition">
                      <div className="flex items-center gap-3">
                        <PatientAvatar fullName={apt.patient.fullName} size="xs" />
                        <div>
                          <h4 className="font-bold text-sm text-gray-900">{apt.patient.fullName}</h4>
                          <p className="text-[10px] text-gray-400 mt-0.5">{new Date().toLocaleDateString('vi-VN')} {apt.bookingTime}</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] font-bold text-gray-700">{apt.reason || 'Viêm họng cấp'}</p>
                        <span className="text-[10px] font-bold text-green-600 bg-green-50 px-2 py-0.5 rounded-md inline-block mt-0.5">Đã tạo</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="p-4 border-t border-gray-100 shrink-0">
                <Link href="/doctor/records" className="w-full py-2.5 bg-white border border-blue-200 text-[#2563EB] rounded-xl font-bold text-sm hover:bg-blue-50 transition flex items-center justify-center gap-2">
                  Tạo hồ sơ mới <ArrowRight size={14} />
                </Link>
              </div>
            </div>

            {/* CỘT 3: THAO TÁC NHANH (4 NÚT) */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 flex flex-col h-[320px]">
              <div className="p-5 border-b border-gray-100 flex justify-between items-center shrink-0">
                <h2 className="font-bold text-base text-gray-900">Thao tác nhanh</h2>
              </div>
              <div className="flex-1 p-5 grid grid-cols-2 grid-rows-2 gap-4">

                <Link href="/doctor/appointments" className="bg-blue-50 hover:bg-[#2563EB] hover:text-white group border border-blue-100 rounded-xl p-3 flex flex-col items-center justify-center text-center transition-all duration-300">
                  <Stethoscope size={24} className="text-[#2563EB] group-hover:text-white mb-2 transition-colors" />
                  <h3 className="font-bold text-sm text-gray-900 group-hover:text-white">Khám bệnh</h3>
                  <p className="text-[10px] text-gray-500 group-hover:text-blue-200 mt-0.5">Tạo hồ sơ khám</p>
                </Link>

                <Link href="/doctor/prescriptions/create" className="bg-blue-50 hover:bg-[#2563EB] hover:text-white group border border-blue-100 rounded-xl p-3 flex flex-col items-center justify-center text-center transition-all duration-300">
                  <Pill size={24} className="text-[#2563EB] group-hover:text-white mb-2 transition-colors" />
                  <h3 className="font-bold text-sm text-gray-900 group-hover:text-white">Đơn thuốc</h3>
                  <p className="text-[10px] text-gray-500 group-hover:text-blue-200 mt-0.5">Tạo đơn thuốc mới</p>
                </Link>

                <Link href="/doctor/records" className="bg-blue-50 hover:bg-[#2563EB] hover:text-white group border border-blue-100 rounded-xl p-3 flex flex-col items-center justify-center text-center transition-all duration-300">
                  <FileText size={24} className="text-[#2563EB] group-hover:text-white mb-2 transition-colors" />
                  <h3 className="font-bold text-sm text-gray-900 group-hover:text-white">Hồ sơ bệnh án</h3>
                  <p className="text-[10px] text-gray-500 group-hover:text-blue-200 mt-0.5">Tạo hồ sơ mới</p>
                </Link>

                <Link href="/doctor/patients" className="bg-blue-50 hover:bg-[#2563EB] hover:text-white group border border-blue-100 rounded-xl p-3 flex flex-col items-center justify-center text-center transition-all duration-300">
                  <User size={24} className="text-[#2563EB] group-hover:text-white mb-2 transition-colors" />
                  <h3 className="font-bold text-sm text-gray-900 group-hover:text-white">Tìm bệnh nhân</h3>
                  <p className="text-[10px] text-gray-500 group-hover:text-blue-200 mt-0.5">Tra cứu hồ sơ bệnh nhân</p>
                </Link>

              </div>
            </div>

          </div>

          <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-4 flex items-center gap-3 mt-6">
            <div className="w-8 h-8 rounded-full bg-yellow-100 text-yellow-600 flex items-center justify-center shrink-0">
              <span className="font-bold text-sm">💡</span>
            </div>
            <p className="text-sm font-medium text-yellow-800">
              <span className="font-bold">Lưu ý:</span> Vui lòng khám bệnh đúng giờ và cập nhật đầy đủ thông tin để đảm bảo chất lượng điều trị.
            </p>
          </div>

        </div>
      </main>
    </div>
  );
}