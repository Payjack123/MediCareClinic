'use client';

import React, { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  ClipboardList,
  GripHorizontal,
  Loader2,
  LogOut,
  ShieldCheck,
  Stethoscope,
  User,
  X,
  Zap,
} from 'lucide-react';
import { demoLogin, UserRole } from '@/app/(auth)/actions/auth';
import { performLogout } from '@/lib/auth-client';
import { getDashboardPath } from '@/lib/auth-navigation';

const SHOW_DEMO_SWITCHER =
  process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN === 'true' ||
  (process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN !== 'false' && process.env.NODE_ENV !== 'production');

const BUTTON_SIZE = 56;
const MARGIN = 12;
const STORAGE_KEY = 'medicare_demo_fab_pos';

const DEMO_ROLES: ReadonlyArray<{
  role: UserRole;
  label: string;
  subtitle: string;
  pathPrefix: string;
  accent: string;
  iconBg: string;
  icon: typeof User;
}> = [
  {
    role: 'PATIENT',
    label: 'Bệnh nhân',
    subtitle: 'Đặt lịch, hồ sơ & thanh toán',
    pathPrefix: '/patient',
    accent: 'border-blue-200 bg-blue-50/70 text-blue-900 hover:bg-blue-100/80 hover:border-blue-300',
    iconBg: 'bg-blue-600 text-white',
    icon: User,
  },
  {
    role: 'DOCTOR',
    label: 'Bác sĩ',
    subtitle: 'Khám bệnh, kê đơn & xét nghiệm',
    pathPrefix: '/doctor',
    accent: 'border-emerald-200 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100/80 hover:border-emerald-300',
    iconBg: 'bg-emerald-600 text-white',
    icon: Stethoscope,
  },
  {
    role: 'RECEPTIONIST',
    label: 'Lễ tân',
    subtitle: 'Tiếp đón, check-in & thu phí',
    pathPrefix: '/receptionist',
    accent: 'border-amber-200 bg-amber-50/70 text-amber-900 hover:bg-amber-100/80 hover:border-amber-300',
    iconBg: 'bg-amber-500 text-white',
    icon: ClipboardList,
  },
  {
    role: 'ADMIN',
    label: 'Quản trị viên',
    subtitle: 'Quản trị hệ thống & RBAC',
    pathPrefix: '/admin',
    accent: 'border-indigo-200 bg-indigo-50/70 text-indigo-900 hover:bg-indigo-100/80 hover:border-indigo-300',
    iconBg: 'bg-indigo-600 text-white',
    icon: ShieldCheck,
  },
];

interface Position {
  x: number;
  y: number;
}

function clampPosition(x: number, y: number): Position {
  if (typeof window === 'undefined') return { x, y };
  const maxX = Math.max(MARGIN, window.innerWidth - BUTTON_SIZE - MARGIN);
  const maxY = Math.max(MARGIN, window.innerHeight - BUTTON_SIZE - MARGIN);
  return {
    x: Math.min(Math.max(MARGIN, x), maxX),
    y: Math.min(Math.max(MARGIN, y), maxY),
  };
}

export default function DemoRoleSwitcher() {
  const pathname = usePathname();
  const containerRef = useRef<HTMLDivElement>(null);

  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState<Position>({ x: 24, y: 24 });
  const [isOpen, setIsOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingRole, setLoadingRole] = useState<UserRole | 'GUEST' | null>(null);
  const [error, setError] = useState('');

  const dragStateRef = useRef<{
    pointerId: number | null;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({
    pointerId: null,
    startClientX: 0,
    startClientY: 0,
    originX: 0,
    originY: 0,
    moved: false,
  });

  // Khôi phục vị trí đã kéo hoặc đặt mặc định ở cạnh phải (tránh chồng lên góc dưới cùng)
  useEffect(() => {
    if (!SHOW_DEMO_SWITCHER) return;

    const getDefaultPosition = () =>
      clampPosition(window.innerWidth - BUTTON_SIZE - 20, window.innerHeight - BUTTON_SIZE - 110);

    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Position>;
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          setPos(clampPosition(parsed.x, parsed.y));
        } else {
          setPos(getDefaultPosition());
        }
      } else {
        setPos(getDefaultPosition());
      }
    } catch {
      setPos(getDefaultPosition());
    }

    setMounted(true);
  }, []);

  // Giữ nút luôn trong khung nhìn khi đổi kích thước cửa sổ
  useEffect(() => {
    if (!mounted) return;
    const handleResize = () => {
      setPos((prev) => clampPosition(prev.x, prev.y));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [mounted]);

  // Đóng menu khi bấm ra ngoài hoặc nhấn Escape
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDownOutside = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDownOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  if (!SHOW_DEMO_SWITCHER || !mounted) {
    return null;
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: pos.x,
      originY: pos.y,
      moved: false,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStateRef.current;
    if (drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;

    if (!drag.moved && Math.hypot(dx, dy) > 5) {
      drag.moved = true;
      setIsOpen(false);
    }

    if (drag.moved) {
      setPos(clampPosition(drag.originX + dx, drag.originY + dy));
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const drag = dragStateRef.current;
    if (drag.pointerId !== e.pointerId) return;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const wasMoved = drag.moved;
    dragStateRef.current.pointerId = null;
    dragStateRef.current.moved = false;
    setIsDragging(false);

    if (wasMoved) {
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      const finalPos = clampPosition(drag.originX + dx, drag.originY + dy);
      setPos(finalPos);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(finalPos));
      } catch {
        // Bỏ qua nếu trình duyệt chặn localStorage
      }
    } else if (!cancelled) {
      setError('');
      setIsOpen((prev) => !prev);
    }
  };

  const handleSwitchRole = async (role: UserRole) => {
    if (loadingRole) return;
    setError('');
    setLoadingRole(role);

    try {
      const res = await demoLogin(role);
      if (res.success) {
        setIsOpen(false);
        // Điều hướng cứng để Middleware và toàn bộ layout nạp lại cookie phiên mới của vai trò vừa chọn
        window.location.href = getDashboardPath(res.role);
      } else {
        setError(res.message || 'Không thể đăng nhập nhanh chế độ Demo.');
        setLoadingRole(null);
      }
    } catch (err) {
      console.error('Lỗi chuyển vai trò demo:', err);
      setError('Lỗi kết nối hệ thống. Vui lòng thử lại!');
      setLoadingRole(null);
    }
  };

  const handleReturnGuestLanding = async () => {
    if (loadingRole) return;
    setError('');
    setLoadingRole('GUEST');
    setIsOpen(false);
    await performLogout('/landing');
  };

  const openLeft = typeof window !== 'undefined' && pos.x + BUTTON_SIZE / 2 > window.innerWidth / 2;
  const openUp = typeof window !== 'undefined' && pos.y + BUTTON_SIZE / 2 > window.innerHeight / 2;

  return (
    <div
      ref={containerRef}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
      }}
      className="fixed z-[9999]"
    >
      {/* Popup danh sách 4 luồng vai trò */}
      {isOpen && (
        <div
          className={`absolute w-72 rounded-2xl bg-white/95 backdrop-blur-xl shadow-2xl shadow-slate-900/20 border border-slate-200/90 p-3.5 animate-in fade-in zoom-in-95 duration-150 ${
            openLeft ? 'right-0' : 'left-0'
          } ${openUp ? 'bottom-[68px]' : 'top-[68px]'}`}
        >
          <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm">
                <Zap className="h-3.5 w-3.5" />
              </div>
              <div>
                <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wide leading-tight">
                  Demo 4 Luồng Vai Trò
                </h3>
                <p className="text-[11px] text-slate-500">Chuyển nhanh Dashboard</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Đóng menu Demo"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {error && (
            <div className="mb-2.5 rounded-xl bg-red-50 border border-red-100 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <div className="space-y-2">
            {DEMO_ROLES.map(({ role, label, subtitle, pathPrefix, accent, iconBg, icon: Icon }) => {
              const isBusy = loadingRole === role;
              const isCurrent = pathname?.startsWith(pathPrefix);
              return (
                <button
                  key={role}
                  type="button"
                  disabled={loadingRole !== null}
                  onClick={() => handleSwitchRole(role)}
                  className={`w-full flex items-center gap-3 p-2.5 rounded-xl border text-left transition-all active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed ${accent}`}
                >
                  <div className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${iconBg}`}>
                    {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-bold truncate">{label}</span>
                      {isCurrent && (
                        <span className="shrink-0 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-bold text-slate-700 shadow-sm border border-slate-200/70">
                          Đang xem
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] opacity-80 truncate mt-0.5">{subtitle}</p>
                  </div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={loadingRole !== null}
            onClick={handleReturnGuestLanding}
            className="mt-2.5 w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-red-50 hover:border-red-200 text-slate-600 hover:text-red-600 text-xs font-bold transition-colors disabled:opacity-60"
          >
            {loadingRole === 'GUEST' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
            Về trang chủ khách (Đăng xuất)
          </button>

          <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <GripHorizontal className="h-3 w-3" /> Kéo nút tròn để di chuyển
            </span>
            <span className="font-semibold text-blue-600">HMAC-SHA256</span>
          </div>
        </div>
      )}

      {/* Nút hình tròn nổi có thể kéo lê tự do */}
      <button
        type="button"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        title="Demo Hội đồng: Bấm để chọn 4 luồng, kéo để di chuyển"
        aria-label="Mở menu Demo 4 luồng vai trò"
        style={{ width: BUTTON_SIZE, height: BUTTON_SIZE }}
        className={`relative rounded-full flex items-center justify-center text-white shadow-xl shadow-blue-600/35 ring-4 ring-white/90 bg-gradient-to-br from-blue-600 via-indigo-600 to-cyan-500 touch-none select-none transition-transform ${
          isDragging ? 'cursor-grabbing scale-110 shadow-2xl' : 'cursor-grab hover:scale-105 active:scale-95'
        }`}
      >
        {loadingRole ? (
          <Loader2 className="h-6 w-6 animate-spin" />
        ) : isOpen ? (
          <X className="h-6 w-6" />
        ) : (
          <Zap className="h-6 w-6 fill-white/20" />
        )}

        {/* Chấm xanh nhỏ báo hiệu đang ở chế độ Demo */}
        {!isOpen && !loadingRole && (
          <span className="absolute -top-0.5 -right-0.5 flex h-3.5 w-3.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-emerald-400 border-2 border-white"></span>
          </span>
        )}
      </button>
    </div>
  );
}
