'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  MessageCircle,
  X,
  Send,
  ChevronDown,
  ArrowLeft,
  Search,
  Maximize2,
  GripHorizontal,
  Loader2,
  Phone,
  CheckCheck,
  Clock,
} from 'lucide-react';
import PatientAvatar from '@/components/PatientAvatar';
import ReceptionistAvatar from '@/components/ReceptionistAvatar';
import { useCurrentReceptionist } from '@/components/ReceptionistAccount';
import type { SupportChatThread } from '@/lib/support-chat';

const BUTTON_SIZE = 58;
const MARGIN = 16;
const POS_STORAGE_KEY = 'medicare_receptionist_inbox_bubble_pos';

const QUICK_REPLIES = [
  'Xin chào! Quầy Lễ tân MediCare có thể hỗ trợ gì cho bạn ạ?',
  'Phòng khám làm việc từ 07:30 – 17:30 mỗi ngày. Bạn muốn đặt khung giờ nào ạ?',
  'Bạn vui lòng gửi họ tên, SĐT và chuyên khoa để lễ tân hỗ trợ đặt lịch ngay nhé.',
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

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const isToday =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();

    if (isToday) {
      return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
  } catch {
    return '';
  }
}

function broadcastUnreadCount(totalUnread: number) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('medicare:support-chat-updated', { detail: { totalUnread } })
    );
  }
}

export default function ReceptionistInboxBubble() {
  const pathname = usePathname();
  const currentReceptionist = useCurrentReceptionist();

  const containerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState<Position>({ x: 24, y: 24 });
  const [isDragging, setIsDragging] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  const [threads, setThreads] = useState<SupportChatThread[]>([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [replyText, setReplyText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSending, setIsSending] = useState(false);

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

  // Khôi phục vị trí bong bóng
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
    } catch {
      setPos(getDefaultPosition());
    }

    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    const handleResize = () => {
      setPos((prev) => clampPosition(prev.x, prev.y));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [mounted]);

  const fetchThreads = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const url = isOpen
        ? '/api/support-chat/receptionist'
        : '/api/support-chat/receptionist?summary=1';
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        if (typeof data.totalUnread === 'number') {
          setTotalUnread(data.totalUnread);
          broadcastUnreadCount(data.totalUnread);
        }
        if (Array.isArray(data.threads)) {
          setThreads(data.threads);
        }
      }
    } catch {
      // Bỏ qua lỗi mạng tạm thời khi polling
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!mounted || pathname === '/receptionist/messages') return;

    fetchThreads(!isOpen);

    const intervalMs = isOpen ? 3000 : 6000;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchThreads(true);
      }
    }, intervalMs);

    const handleExternalUpdate = (event: Event) => {
      const customEvent = event as CustomEvent<{ totalUnread?: number }>;
      if (typeof customEvent.detail?.totalUnread === 'number') {
        setTotalUnread(customEvent.detail.totalUnread);
      }
    };

    window.addEventListener('medicare:support-chat-updated', handleExternalUpdate);
    return () => {
      clearInterval(timer);
      window.removeEventListener('medicare:support-chat-updated', handleExternalUpdate);
    };
  }, [mounted, pathname, isOpen, fetchThreads]);

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;

  // Đánh dấu đã đọc khi mở 1 hội thoại có tin chưa đọc
  useEffect(() => {
    if (!isOpen || !activeThread || activeThread.unreadByReceptionist <= 0) return;

    const markRead = async () => {
      try {
        const res = await fetch('/api/support-chat/receptionist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ threadId: activeThread.id, action: 'markRead' }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.success) {
          setThreads((prev) =>
            prev.map((t) =>
              t.id === activeThread.id ? { ...t, unreadByReceptionist: 0 } : t
            )
          );
          if (typeof data.totalUnread === 'number') {
            setTotalUnread(data.totalUnread);
            broadcastUnreadCount(data.totalUnread);
          }
        }
      } catch {
        // Ignore transient errors
      }
    };

    markRead();
  }, [isOpen, activeThread?.id, activeThread?.unreadByReceptionist]);

  useEffect(() => {
    if (isOpen && activeThread) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, activeThread?.id, activeThread?.messages.length]);

  useEffect(() => {
    if (isOpen && activeThread) {
      setTimeout(() => inputRef.current?.focus(), 120);
    }
  }, [isOpen, activeThread?.id]);

  const handleSendReply = async (overrideText?: string) => {
    const content = (overrideText ?? replyText).trim();
    if (!activeThread || !content || isSending) return;

    setIsSending(true);
    if (!overrideText) setReplyText('');

    try {
      const res = await fetch('/api/support-chat/receptionist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId: activeThread.id,
          action: 'reply',
          content,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success && data.thread) {
        setThreads((prev) => {
          const updated = prev.map((t) => (t.id === data.thread.id ? data.thread : t));
          return updated.sort(
            (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
          );
        });
        if (typeof data.totalUnread === 'number') {
          setTotalUnread(data.totalUnread);
          broadcastUnreadCount(data.totalUnread);
        }
      } else if (!overrideText) {
        setReplyText(content);
      }
    } catch {
      if (!overrideText) setReplyText(content);
    } finally {
      setIsSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendReply();
    }
  };

  // Kéo thả bong bóng tròn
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

  // Tự ẩn khi lễ tân đang ở trang Tin nhắn hỗ trợ toàn màn hình
  if (!mounted || pathname === '/receptionist/messages') return null;

  const openLeft = typeof window !== 'undefined' && pos.x + BUTTON_SIZE / 2 > window.innerWidth / 2;
  const openUp = typeof window !== 'undefined' && pos.y + BUTTON_SIZE / 2 > window.innerHeight / 2;

  const filteredThreads = threads.filter((t) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const lastMsg = t.messages.at(-1)?.content || '';
    return (
      t.visitorName.toLowerCase().includes(q) ||
      t.visitorPhone.toLowerCase().includes(q) ||
      lastMsg.toLowerCase().includes(q)
    );
  });

  return (
    <div
      ref={containerRef}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
      }}
      className="fixed z-50"
    >
      {/* KHUNG CHAT MINI MESSENGER CỦA LỄ TÂN */}
      {isOpen && (
        <div
          className={`absolute w-[370px] sm:w-[400px] max-w-[calc(100vw-24px)] h-[540px] max-h-[calc(100vh-110px)] bg-white rounded-3xl shadow-2xl shadow-blue-950/20 border border-slate-200 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200 ${
            openLeft ? 'right-0' : 'left-0'
          } ${openUp ? 'bottom-[70px]' : 'top-[70px]'}`}
        >
          {/* Header */}
          <div className="bg-gradient-to-r from-[#2563EB] to-blue-700 text-white px-4 py-3.5 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              {activeThread ? (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveThreadId(null)}
                    className="p-1.5 -ml-1 text-blue-100 hover:text-white hover:bg-white/15 rounded-lg transition cursor-pointer shrink-0"
                    title="Quay lại danh sách hội thoại"
                  >
                    <ArrowLeft size={17} />
                  </button>
                  <PatientAvatar fullName={activeThread.visitorName} size="xs" />
                  <div className="min-w-0">
                    <h4 className="font-bold text-sm text-white truncate">
                      {activeThread.visitorName}
                    </h4>
                    <p className="text-[11px] text-blue-100 truncate">
                      {activeThread.isRegisteredPatient ? 'Tài khoản Bệnh nhân' : 'Khách Landing Page'}
                      {activeThread.visitorPhone ? ` • ${activeThread.visitorPhone}` : ''}
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <div className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center shrink-0">
                    <MessageCircle size={19} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-bold text-sm text-white truncate">Tin nhắn hỗ trợ</h4>
                    <p className="text-[11px] text-blue-100 truncate">
                      {totalUnread > 0
                        ? `${totalUnread} tin nhắn chưa đọc từ bệnh nhân`
                        : 'Trả lời nhanh bệnh nhân & khách truy cập'}
                    </p>
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <Link
                href="/receptionist/messages"
                onClick={() => setIsOpen(false)}
                className="p-1.5 text-blue-100 hover:text-white hover:bg-white/15 rounded-lg transition"
                title="Mở trang Tin nhắn toàn màn hình"
              >
                <Maximize2 size={15} />
              </Link>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 text-blue-100 hover:text-white hover:bg-white/15 rounded-lg transition cursor-pointer"
                title="Thu gọn"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* VIEW 1: DANH SÁCH HỘI THOẠI */}
          {!activeThread ? (
            <>
              <div className="p-3 border-b border-slate-100 bg-white shrink-0">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm tên bệnh nhân, SĐT, nội dung..."
                    className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#2563EB] focus:bg-white transition"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 bg-[#F8FAFC]">
                {isLoading && threads.length === 0 ? (
                  <div className="h-full flex items-center justify-center gap-2 text-xs text-slate-400">
                    <Loader2 size={16} className="animate-spin text-[#2563EB]" />
                    Đang tải hộp thư...
                  </div>
                ) : filteredThreads.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center px-6 text-center space-y-2">
                    <div className="w-12 h-12 rounded-full bg-blue-50 text-[#2563EB] flex items-center justify-center">
                      <MessageCircle size={22} />
                    </div>
                    <p className="text-sm font-semibold text-slate-700">Chưa có tin nhắn nào</p>
                    <p className="text-xs text-slate-400">
                      Tin nhắn từ Bệnh nhân và Landing Page sẽ tự động hiển thị tại đây.
                    </p>
                  </div>
                ) : (
                  filteredThreads.map((thread) => {
                    const lastMsg = thread.messages.at(-1);
                    const hasUnread = thread.unreadByReceptionist > 0;
                    return (
                      <button
                        key={thread.id}
                        type="button"
                        onClick={() => setActiveThreadId(thread.id)}
                        className="w-full text-left px-4 py-3 bg-white hover:bg-blue-50/60 flex items-start gap-3 transition cursor-pointer"
                      >
                        <PatientAvatar fullName={thread.visitorName} size="sm" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`text-xs sm:text-sm truncate ${
                                  hasUnread ? 'font-bold text-slate-900' : 'font-semibold text-slate-800'
                                }`}
                              >
                                {thread.visitorName}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${
                                  thread.isRegisteredPatient
                                    ? 'bg-blue-100 text-blue-700'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {thread.isRegisteredPatient ? 'BN' : 'Khách'}
                              </span>
                            </div>
                            <span className="text-[10px] text-slate-400 shrink-0">
                              {formatShortTime(thread.updatedAt)}
                            </span>
                          </div>
                          {thread.visitorPhone && (
                            <p className="text-[10px] text-blue-600 font-medium flex items-center gap-1 mt-0.5">
                              <Phone size={9} /> {thread.visitorPhone}
                            </p>
                          )}
                          <div className="flex items-center justify-between gap-2 mt-1">
                            <p
                              className={`text-xs truncate ${
                                hasUnread ? 'font-semibold text-slate-800' : 'text-slate-500'
                              }`}
                            >
                              {lastMsg
                                ? `${lastMsg.sender === 'receptionist' ? 'Bạn: ' : ''}${lastMsg.content}`
                                : 'Chưa có tin nhắn'}
                            </p>
                            {hasUnread && (
                              <span className="min-w-4 h-4 px-1 rounded-full bg-[#2563EB] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                                {thread.unreadByReceptionist}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="px-4 py-2.5 bg-white border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400 shrink-0">
                <span className="inline-flex items-center gap-1">
                  <GripHorizontal size={12} /> Kéo nút tròn để di chuyển
                </span>
                <Link
                  href="/receptionist/messages"
                  onClick={() => setIsOpen(false)}
                  className="text-[#2563EB] font-semibold hover:underline"
                >
                  Xem toàn màn hình →
                </Link>
              </div>
            </>
          ) : (
            /* VIEW 2: CHI TIẾT HỘI THOẠI */
            <>
              <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#F8FAFC]">
                {activeThread.messages.map((msg) => {
                  const isReceptionist = msg.sender === 'receptionist';
                  return (
                    <div
                      key={msg.id}
                      className={`flex items-end gap-2 max-w-[88%] ${
                        isReceptionist ? 'ml-auto flex-row-reverse' : 'mr-auto'
                      }`}
                    >
                      {isReceptionist ? (
                        <ReceptionistAvatar
                          fullName={msg.senderName || currentReceptionist?.fullName}
                          avatar={currentReceptionist?.avatar}
                          size="xs"
                        />
                      ) : (
                        <PatientAvatar fullName={activeThread.visitorName} size="xs" />
                      )}
                      <div className={`flex flex-col ${isReceptionist ? 'items-end' : 'items-start'}`}>
                        <div
                          className={`px-3 py-2 rounded-2xl text-xs sm:text-sm leading-relaxed whitespace-pre-wrap shadow-2xs ${
                            isReceptionist
                              ? 'bg-[#2563EB] text-white rounded-br-sm'
                              : 'bg-white text-slate-800 border border-slate-200/80 rounded-bl-sm'
                          }`}
                        >
                          {msg.content}
                        </div>
                        <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 mt-0.5 px-1">
                          <Clock size={9} />
                          {formatShortTime(msg.createdAt)}
                          {isReceptionist && <CheckCheck size={11} className="text-blue-500" />}
                        </span>
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {/* Mẫu trả lời nhanh + Ô nhập */}
              <div className="p-3 bg-white border-t border-slate-100 space-y-2 shrink-0">
                <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                  {QUICK_REPLIES.map((tpl, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setReplyText(tpl)}
                      className="text-[11px] px-2.5 py-1 rounded-full bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-[#2563EB] border border-slate-200 hover:border-blue-200 whitespace-nowrap transition cursor-pointer"
                    >
                      {tpl.length > 34 ? `${tpl.slice(0, 34)}…` : tpl}
                    </button>
                  ))}
                </div>

                <div className="flex items-end gap-2 bg-slate-50 rounded-2xl border border-slate-200 px-3 py-1.5 focus-within:border-[#2563EB] focus-within:bg-white focus-within:ring-2 focus-within:ring-blue-100 transition">
                  <textarea
                    ref={inputRef}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={handleKeyDown}
                    rows={1}
                    placeholder={`Trả lời ${activeThread.visitorName}...`}
                    className="w-full bg-transparent resize-none text-xs sm:text-sm text-slate-800 placeholder-slate-400 focus:outline-none py-1 max-h-20"
                  />
                  <button
                    type="button"
                    onClick={() => handleSendReply()}
                    disabled={!replyText.trim() || isSending}
                    className="w-8 h-8 rounded-full bg-[#2563EB] hover:bg-blue-700 text-white flex items-center justify-center shrink-0 disabled:opacity-40 transition cursor-pointer"
                    title="Gửi phản hồi"
                  >
                    {isSending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* BONG BÓNG TRÒN NỔI DI CHUYỂN ĐƯỢC CHO LỄ TÂN */}
      <button
        type="button"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        style={{ width: BUTTON_SIZE, height: BUTTON_SIZE }}
        aria-label={isOpen ? 'Đóng bong bóng tin nhắn hỗ trợ' : 'Mở bong bóng tin nhắn hỗ trợ'}
        title="Tin nhắn hỗ trợ khách hàng • Bấm để mở, kéo để di chuyển"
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

        {!isOpen && totalUnread > 0 ? (
          <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-red-500 text-white text-[10px] font-black flex items-center justify-center border-2 border-white shadow-sm animate-bounce">
            {totalUnread > 9 ? '9+' : totalUnread}
          </span>
        ) : !isOpen ? (
          <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 bg-emerald-400 border-2 border-white rounded-full"></span>
        ) : null}
      </button>
    </div>
  );
}
