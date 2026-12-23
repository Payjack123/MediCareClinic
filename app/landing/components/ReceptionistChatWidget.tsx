'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import {
  MessageCircle,
  X,
  Send,
  GripHorizontal,
  User,
  Phone,
  Loader2,
  ChevronDown,
  Headset,
  Edit3,
  Check,
  ShieldCheck,
} from 'lucide-react';
import ReceptionistAvatar from '@/components/ReceptionistAvatar';
import type { SupportChatMessage, SupportChatThread } from '@/lib/support-chat';

interface ChatAuthIdentity {
  id: number;
  fullName: string;
  phone: string;
  role: string;
  patientCode: string | null;
  threadId: string;
}

const BUTTON_SIZE = 58;
const MARGIN = 16;
const POS_STORAGE_KEY = 'medicare_receptionist_chat_pos';
const THREAD_STORAGE_KEY = 'medicare_receptionist_chat_thread_id';
const VISITOR_STORAGE_KEY = 'medicare_receptionist_chat_visitor';

const QUICK_QUESTIONS = [
  'Tôi muốn đặt lịch khám',
  'Hỏi về giá khám & BHYT',
  'Giờ làm việc của phòng khám',
  'Tư vấn chọn chuyên khoa phù hợp',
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

function formatMessageTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export default function ReceptionistChatWidget() {
  const pathname = usePathname();
  const containerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState<Position>({ x: 24, y: 24 });
  const [isDragging, setIsDragging] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [showTooltip, setShowTooltip] = useState(true);

  const [guestThreadId, setGuestThreadId] = useState('');
  const [authIdentity, setAuthIdentity] = useState<ChatAuthIdentity | null>(null);
  const [visitorName, setVisitorName] = useState('');
  const [visitorPhone, setVisitorPhone] = useState('');
  const [isEditingProfile, setIsEditingProfile] = useState(false);

  const [messages, setMessages] = useState<SupportChatMessage[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const activeThreadId = authIdentity?.threadId || guestThreadId;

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

  // Khôi phục vị trí bong bóng, mã hội thoại và thông tin khách từ localStorage
  useEffect(() => {
    const getDefaultPosition = () =>
      clampPosition(window.innerWidth - BUTTON_SIZE - 24, window.innerHeight - BUTTON_SIZE - 24);

    try {
      const savedPos = localStorage.getItem(POS_STORAGE_KEY);
      if (savedPos) {
        const parsed = JSON.parse(savedPos) as Partial<Position>;
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          setPos(clampPosition(parsed.x, parsed.y));
        } else {
          setPos(getDefaultPosition());
        }
      } else {
        setPos(getDefaultPosition());
      }

      let savedThreadId = localStorage.getItem(THREAD_STORAGE_KEY);
      if (!savedThreadId || savedThreadId.startsWith('patient_')) {
        savedThreadId = `web_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        localStorage.setItem(THREAD_STORAGE_KEY, savedThreadId);
      }
      setGuestThreadId(savedThreadId);

      const savedVisitor = localStorage.getItem(VISITOR_STORAGE_KEY);
      if (savedVisitor) {
        const parsedVisitor = JSON.parse(savedVisitor) as { name?: string; phone?: string };
        if (parsedVisitor.name) setVisitorName(parsedVisitor.name);
        if (parsedVisitor.phone) setVisitorPhone(parsedVisitor.phone);
      }
    } catch {
      setPos(getDefaultPosition());
      setGuestThreadId(`web_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    }

    setMounted(true);
  }, []);

  // Giữ bong bóng luôn trong khung nhìn khi đổi kích thước cửa sổ
  useEffect(() => {
    if (!mounted) return;
    const handleResize = () => {
      setPos((prev) => clampPosition(prev.x, prev.y));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [mounted]);

  const fetchThread = useCallback(
    async (markRead = false) => {
      if (!guestThreadId) return;
      try {
        const url = `/api/support-chat?threadId=${encodeURIComponent(guestThreadId)}${markRead ? '&markRead=1' : ''}`;
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data.success) {
          setAuthIdentity(data.identity || null);
          if (data.thread) {
            const thread = data.thread as SupportChatThread;
            setMessages(thread.messages || []);
            const nextUnread = markRead ? 0 : thread.unreadByVisitor || 0;
            setUnreadCount(nextUnread);
            window.dispatchEvent(
              new CustomEvent('medicare:patient-chat-updated', {
                detail: { unreadByVisitor: nextUnread },
              })
            );
          } else {
            setMessages([]);
            setUnreadCount(0);
          }
        }
      } catch {
        // Bỏ qua lỗi mạng tạm thời khi polling
      }
    },
    [guestThreadId]
  );

  // Tải lịch sử & tự động polling đồng bộ phản hồi từ Lễ tân (cập nhật ngay khi đổi trang / đổi tài khoản)
  useEffect(() => {
    if (!mounted || !guestThreadId) return;

    fetchThread(isOpen);

    const intervalMs = isOpen ? 3000 : 8000;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchThread(isOpen);
      }
    }, intervalMs);

    return () => clearInterval(timer);
  }, [mounted, guestThreadId, pathname, isOpen, fetchThread]);

  // Cuộn xuống tin nhắn mới nhất và focus ô nhập khi mở khung chat
  useEffect(() => {
    if (isOpen) {
      setShowTooltip(false);
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 150);
    }
  }, [isOpen]);

  const persistVisitorInfo = (name: string, phone: string) => {
    try {
      localStorage.setItem(VISITOR_STORAGE_KEY, JSON.stringify({ name: name.trim(), phone: phone.trim() }));
    } catch {
      // Ignore storage error
    }
  };

  const handleSend = async (overrideText?: string) => {
    const content = (overrideText ?? input).trim();
    if (!content || !activeThreadId || isSending) return;

    setIsSending(true);
    setErrorMsg('');
    if (!overrideText) setInput('');
    if (!authIdentity) {
      persistVisitorInfo(visitorName, visitorPhone);
    }

    try {
      const res = await fetch('/api/support-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId: guestThreadId,
          visitorName: authIdentity?.fullName || visitorName.trim() || 'Khách truy cập',
          visitorPhone: authIdentity?.phone || visitorPhone.trim(),
          content,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success && data.thread) {
        if (data.identity !== undefined) {
          setAuthIdentity(data.identity);
        }
        setMessages(data.thread.messages || []);
        setUnreadCount(0);
      } else {
        setErrorMsg(data.message || 'Không gửi được tin nhắn, vui lòng thử lại.');
        if (!overrideText) setInput(content);
      }
    } catch {
      setErrorMsg('Lỗi kết nối mạng. Bạn có thể gọi hotline 0941.298.865.');
      if (!overrideText) setInput(content);
    } finally {
      setIsSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // Xử lý kéo thả bong bóng tròn giống Messenger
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
      setShowTooltip(false);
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
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(finalPos));
      } catch {
        // Ignore storage error
      }
    } else if (!cancelled) {
      setIsOpen((prev) => !prev);
    }
  };

  if (!mounted || pathname === '/patient/messages') return null;

  const openLeft = typeof window !== 'undefined' && pos.x + BUTTON_SIZE / 2 > window.innerWidth / 2;
  const openUp = typeof window !== 'undefined' && pos.y + BUTTON_SIZE / 2 > window.innerHeight / 2;

  return (
    <div
      ref={containerRef}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
      }}
      className="fixed z-50"
    >
      {/* KHUNG CHAT MESSENGER MỞ RA / ĐÓNG VÀO */}
      {isOpen && (
        <div
          className={`absolute w-[360px] sm:w-[390px] max-w-[calc(100vw-24px)] h-[520px] max-h-[calc(100vh-110px)] bg-white rounded-3xl shadow-2xl shadow-blue-950/20 border border-slate-200 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200 ${
            openLeft ? 'right-0' : 'left-0'
          } ${openUp ? 'bottom-[70px]' : 'top-[70px]'}`}
        >
          {/* Header Messenger */}
          <div className="bg-gradient-to-r from-[#2563EB] to-blue-700 text-white px-4 py-3.5 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative shrink-0">
                <ReceptionistAvatar fullName="Lễ tân MediCare" size="sm" />
                <span className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-400 border-2 border-blue-700 rounded-full"></span>
              </div>
              <div className="min-w-0">
                <h4 className="font-bold text-sm text-white truncate">Lễ tân MediCare</h4>
                <p className="text-[11px] text-blue-100 truncate">
                  Trực tuyến • Hỗ trợ đặt lịch & giải đáp
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {!authIdentity && (
                <button
                  type="button"
                  onClick={() => setIsEditingProfile((prev) => !prev)}
                  className="p-1.5 text-blue-100 hover:text-white hover:bg-white/15 rounded-lg transition cursor-pointer"
                  title="Cập nhật tên & SĐT để lễ tân tiện liên hệ"
                >
                  <Edit3 size={15} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 text-blue-100 hover:text-white hover:bg-white/15 rounded-lg transition cursor-pointer"
                title="Thu gọn khung chat"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Thanh thông tin tài khoản đang đăng nhập hoặc thông tin khách vãng lai */}
          {authIdentity ? (
            <div className="bg-blue-50/80 border-b border-blue-100 px-4 py-2 flex items-center justify-between gap-2 text-[11px] text-blue-900 shrink-0">
              <span className="inline-flex items-center gap-1.5 truncate font-medium">
                <ShieldCheck size={14} className="text-[#2563EB] shrink-0" />
                <span className="truncate">
                  Đang chat: <strong>{authIdentity.fullName}</strong>
                  {authIdentity.patientCode ? ` (${authIdentity.patientCode})` : ''}
                  {authIdentity.phone ? ` • ${authIdentity.phone}` : ''}
                </span>
              </span>
              <span className="px-2 py-0.5 rounded-full bg-white text-[#2563EB] border border-blue-200 font-bold text-[10px] shrink-0">
                Riêng tư
              </span>
            </div>
          ) : isEditingProfile ? (
            <div className="bg-blue-50/80 border-b border-blue-100 px-4 py-3 space-y-2 shrink-0">
              <p className="text-[11px] font-bold text-blue-800">
                Thông tin của bạn (giúp lễ tân hỗ trợ đặt lịch nhanh hơn)
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div className="relative">
                  <User size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    value={visitorName}
                    onChange={(e) => setVisitorName(e.target.value)}
                    placeholder="Họ và tên"
                    className="w-full pl-8 pr-2.5 py-1.5 bg-white border border-blue-200 rounded-lg text-xs text-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div className="relative">
                  <Phone size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="tel"
                    value={visitorPhone}
                    onChange={(e) => setVisitorPhone(e.target.value)}
                    placeholder="Số điện thoại"
                    className="w-full pl-8 pr-2.5 py-1.5 bg-white border border-blue-200 rounded-lg text-xs text-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    persistVisitorInfo(visitorName, visitorPhone);
                    setIsEditingProfile(false);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1 bg-[#2563EB] hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition cursor-pointer"
                >
                  <Check size={12} /> Lưu thông tin
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-slate-50 border-b border-slate-100 px-4 py-2 flex items-center justify-between text-[11px] text-slate-500 shrink-0">
              <span className="truncate">
                {visitorName || visitorPhone ? (
                  <>
                    Khách: <strong className="text-slate-700">{visitorName || 'Khách truy cập'}</strong>
                    {visitorPhone ? ` • ${visitorPhone}` : ''}
                  </>
                ) : (
                  'Bạn có thể nhắn ngay hoặc thêm tên/SĐT để tiện hỗ trợ'
                )}
              </span>
              <button
                type="button"
                onClick={() => setIsEditingProfile(true)}
                className="text-[#2563EB] font-semibold hover:underline shrink-0 ml-2 cursor-pointer"
              >
                {visitorName || visitorPhone ? 'Sửa' : 'Thêm SĐT'}
              </button>
            </div>
          )}

          {/* Nội dung hội thoại */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#F8FAFC] text-sm">
            {/* Lời chào mặc định từ lễ tân */}
            <div className="flex items-end gap-2 max-w-[88%]">
              <ReceptionistAvatar fullName="Lễ tân MediCare" size="xs" />
              <div className="bg-white text-slate-800 border border-slate-200/80 px-3.5 py-2.5 rounded-2xl rounded-bl-sm shadow-2xs text-xs sm:text-sm leading-relaxed">
                Xin chào! 👋 Quầy <strong>Lễ tân MediCare</strong> sẵn sàng hỗ trợ bạn đặt lịch khám, tra cứu giờ khám, chi phí hoặc thủ tục BHYT. Bạn cần hỗ trợ gì ạ?
              </div>
            </div>

            {messages.map((msg) => {
              const isVisitor = msg.sender === 'visitor';
              return (
                <div
                  key={msg.id}
                  className={`flex items-end gap-2 max-w-[88%] ${
                    isVisitor ? 'ml-auto flex-row-reverse' : 'mr-auto'
                  }`}
                >
                  {!isVisitor && (
                    <ReceptionistAvatar fullName={msg.senderName || 'Lễ tân'} size="xs" />
                  )}
                  <div className={`flex flex-col ${isVisitor ? 'items-end' : 'items-start'}`}>
                    {!isVisitor && (
                      <span className="text-[10px] font-semibold text-slate-400 px-1 mb-0.5">
                        {msg.senderName || 'Lễ tân MediCare'}
                      </span>
                    )}
                    <div
                      className={`px-3.5 py-2.5 rounded-2xl text-xs sm:text-sm leading-relaxed whitespace-pre-wrap shadow-2xs ${
                        isVisitor
                          ? 'bg-[#2563EB] text-white rounded-br-sm'
                          : 'bg-white text-slate-800 border border-slate-200/80 rounded-bl-sm'
                      }`}
                    >
                      {msg.content}
                    </div>
                    <span className="text-[10px] text-slate-400 mt-0.5 px-1">
                      {formatMessageTime(msg.createdAt)}
                    </span>
                  </div>
                </div>
              );
            })}

            {/* Gợi ý nhanh khi chưa gửi tin nhắn nào */}
            {messages.length === 0 && (
              <div className="pt-2 space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-400 px-1">Câu hỏi thường gặp:</p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={isSending}
                      onClick={() => handleSend(q)}
                      className="text-left text-xs bg-white hover:bg-blue-50 hover:text-[#2563EB] text-slate-700 border border-slate-200 hover:border-blue-200 px-3 py-1.5 rounded-full transition font-medium cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2">
                {errorMsg}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Ô nhập tin nhắn */}
          <div className="p-3 bg-white border-t border-slate-100 shrink-0">
            <div className="flex items-end gap-2 bg-slate-50 rounded-2xl border border-slate-200 px-3 py-1.5 focus-within:border-[#2563EB] focus-within:bg-white focus-within:ring-2 focus-within:ring-blue-100 transition">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Nhắn tin cho lễ tân MediCare..."
                rows={1}
                className="w-full bg-transparent resize-none text-xs sm:text-sm text-slate-800 placeholder-slate-400 focus:outline-none py-1 max-h-20"
              />
              <button
                type="button"
                onClick={() => handleSend()}
                disabled={!input.trim() || isSending}
                className="w-8 h-8 rounded-full bg-[#2563EB] hover:bg-blue-700 text-white flex items-center justify-center shrink-0 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                title="Gửi tin nhắn"
              >
                {isSending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
              </button>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400 px-1">
              <span className="inline-flex items-center gap-1">
                <GripHorizontal size={11} /> Kéo nút tròn để di chuyển
              </span>
              <span className="inline-flex items-center gap-1 text-blue-600 font-medium">
                <Headset size={11} /> Kết nối trực tiếp Lễ tân
              </span>
            </div>
          </div>
        </div>
      )}

      {/* BONG BÓNG GỢI Ý KHI THU GỌN */}
      {!isOpen && showTooltip && !isDragging && (
        <div
          onClick={() => setIsOpen(true)}
          className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap bg-white text-slate-800 py-2 px-3.5 rounded-2xl shadow-xl border border-slate-100 flex items-center gap-2.5 cursor-pointer hover:shadow-2xl transition animate-in fade-in duration-200 ${
            openLeft ? 'right-[70px]' : 'left-[70px]'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping shrink-0"></span>
          <div className="flex flex-col">
            <span className="text-xs font-bold text-slate-900">Nhắn tin với Lễ tân</span>
            <span className="text-[10px] text-slate-500">Hỗ trợ đặt lịch & giải đáp ngay</span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowTooltip(false);
            }}
            className="text-slate-400 hover:text-slate-600 ml-0.5 p-0.5 rounded-full hover:bg-slate-100"
            title="Đóng gợi ý"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* BONG BÓNG TRÒN NỔI DI CHUYỂN ĐƯỢC (MESSENGER CHAT HEAD) */}
      <button
        type="button"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        style={{ width: BUTTON_SIZE, height: BUTTON_SIZE }}
        aria-label={isOpen ? 'Đóng khung nhắn tin với lễ tân' : 'Mở khung nhắn tin với lễ tân'}
        title={isOpen ? 'Bấm để đóng • Kéo để di chuyển' : 'Nhắn tin với Lễ tân • Kéo để di chuyển'}
        className={`relative rounded-full flex items-center justify-center text-white shadow-xl shadow-blue-600/35 ring-4 ring-white touch-none select-none transition-transform ${
          isOpen
            ? 'bg-slate-800 hover:bg-slate-900'
            : 'bg-gradient-to-tr from-[#2563EB] via-blue-600 to-sky-500'
        } ${isDragging ? 'cursor-grabbing scale-110 shadow-2xl' : 'cursor-grab hover:scale-105 active:scale-95'}`}
      >
        {isOpen ? (
          <ChevronDown size={26} />
        ) : (
          <MessageCircle size={27} className="fill-white/15" />
        )}

        {/* Chấm xanh trực tuyến hoặc số tin nhắn chưa đọc từ Lễ tân */}
        {!isOpen && unreadCount > 0 ? (
          <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-red-500 text-white text-[10px] font-black flex items-center justify-center border-2 border-white shadow-sm animate-bounce">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        ) : !isOpen ? (
          <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 bg-emerald-400 border-2 border-white rounded-full"></span>
        ) : null}
      </button>
    </div>
  );
}
