'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import {
  Search,
  Send,
  RefreshCw,
  MessageSquare,
  Phone,
  Clock,
  CalendarPlus,
  Loader2,
  CheckCheck,
  Sparkles,
} from 'lucide-react';
import PatientAvatar from '@/components/PatientAvatar';
import ReceptionistAvatar from '@/components/ReceptionistAvatar';
import { useCurrentReceptionist } from '@/components/ReceptionistAccount';
import type { SupportChatThread } from '@/lib/support-chat';

const QUICK_REPLIES = [
  'Xin chào! Quầy Lễ tân MediCare có thể hỗ trợ gì cho bạn ạ?',
  'Phòng khám làm việc từ 07:30 – 17:30 tất cả các ngày trong tuần. Bạn muốn đặt lịch khung giờ nào ạ?',
  'Bạn vui lòng gửi giúp họ tên, SĐT và chuyên khoa muốn khám để lễ tân hỗ trợ đặt lịch ngay nhé.',
  'Phòng khám có áp dụng BHYT. Khi đến khám bạn chỉ cần mang theo CCCD hoặc thẻ BHYT trên ứng dụng VNeID/VssID ạ.',
];

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const isSameDay =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();

    if (isSameDay) {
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

export default function ReceptionistMessagesPage() {
  const currentReceptionist = useCurrentReceptionist();
  const [threads, setThreads] = useState<SupportChatThread[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'UNREAD'>('ALL');
  const [replyText, setReplyText] = useState('');
  const [isSending, setIsSending] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const prevMsgCountRef = useRef<number>(0);

  const fetchThreads = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const res = await fetch('/api/support-chat/receptionist', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.success && Array.isArray(data.threads)) {
        setThreads(data.threads);
        broadcastUnreadCount(data.totalUnread ?? 0);
        setSelectedThreadId((prev) => {
          if (prev && data.threads.some((t: SupportChatThread) => t.id === prev)) {
            return prev;
          }
          return data.threads[0]?.id ?? null;
        });
      }
    } catch (err) {
      console.error('Lỗi tải danh sách tin nhắn:', err);
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchThreads(false);

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchThreads(true);
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [fetchThreads]);

  const activeThread = threads.find((t) => t.id === selectedThreadId) || null;

  // Đánh dấu đã đọc khi lễ tân mở xem hội thoại có tin chưa đọc
  useEffect(() => {
    if (!activeThread || activeThread.unreadByReceptionist <= 0) return;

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
            broadcastUnreadCount(data.totalUnread);
          }
        }
      } catch {
        // Ignore transient errors
      }
    };

    markRead();
  }, [activeThread?.id, activeThread?.unreadByReceptionist]);

  // Tự cuộn khi chuyển hội thoại hoặc có tin nhắn mới
  useEffect(() => {
    const count = activeThread?.messages.length ?? 0;
    if (count !== prevMsgCountRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      prevMsgCountRef.current = count;
    }
  }, [activeThread?.id, activeThread?.messages.length]);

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

  const totalUnreadThreads = threads.filter((t) => t.unreadByReceptionist > 0).length;

  const filteredThreads = threads.filter((t) => {
    if (filterMode === 'UNREAD' && t.unreadByReceptionist <= 0) return false;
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
    <div className="h-[calc(100vh-140px)] min-h-[560px] flex flex-col space-y-4">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Tin nhắn hỗ trợ khách hàng</h1>
          <p className="text-sm text-slate-500">
            Tiếp nhận và giải đáp trực tiếp tin nhắn từ bệnh nhân trên trang Landing Page
          </p>
        </div>
        <button
          type="button"
          onClick={() => fetchThreads(false)}
          className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-sm font-semibold text-slate-700 shadow-2xs transition cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw size={15} className={isLoading ? 'animate-spin text-[#2563EB]' : ''} />
          Làm mới
        </button>
      </div>

      {/* Main 2-column Messenger Layout */}
      <div className="flex-1 bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-0">
        {/* LEFT COLUMN: Conversation List */}
        <div className="lg:col-span-4 border-r border-slate-200/80 flex flex-col min-h-0 bg-slate-50/40">
          <div className="p-4 border-b border-slate-100 space-y-3 bg-white shrink-0">
            <div className="relative">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên khách, SĐT, nội dung..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB] focus:bg-white transition"
              />
            </div>

            <div className="flex gap-1.5 bg-slate-100 p-1 rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => setFilterMode('ALL')}
                className={`flex-1 py-1.5 rounded-lg transition cursor-pointer ${
                  filterMode === 'ALL'
                    ? 'bg-white text-[#2563EB] shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tất cả ({threads.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('UNREAD')}
                className={`flex-1 py-1.5 rounded-lg transition cursor-pointer ${
                  filterMode === 'UNREAD'
                    ? 'bg-white text-[#2563EB] shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Chưa đọc ({totalUnreadThreads})
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {isLoading ? (
              <div className="py-16 flex items-center justify-center gap-2 text-sm text-slate-400">
                <Loader2 size={18} className="animate-spin text-[#2563EB]" />
                Đang tải hội thoại...
              </div>
            ) : filteredThreads.length === 0 ? (
              <div className="py-16 px-6 text-center space-y-2">
                <div className="w-12 h-12 rounded-full bg-blue-50 text-[#2563EB] flex items-center justify-center mx-auto">
                  <MessageSquare size={22} />
                </div>
                <p className="text-sm font-semibold text-slate-700">Chưa có cuộc trò chuyện nào</p>
                <p className="text-xs text-slate-400">
                  Khi khách hoặc bệnh nhân nhắn tin từ Landing Page, hội thoại sẽ tự động xuất hiện tại đây.
                </p>
              </div>
            ) : (
              filteredThreads.map((thread) => {
                const isSelected = thread.id === activeThread?.id;
                const lastMessage = thread.messages.at(-1);
                const hasUnread = thread.unreadByReceptionist > 0;

                return (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => setSelectedThreadId(thread.id)}
                    className={`w-full text-left p-4 flex items-start gap-3 transition cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/80 border-l-4 border-l-[#2563EB]'
                        : 'hover:bg-white'
                    }`}
                  >
                    <PatientAvatar fullName={thread.visitorName} size="base" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`text-sm truncate ${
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
                            {thread.isRegisteredPatient ? 'Bệnh nhân' : 'Khách'}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {formatShortTime(thread.updatedAt)}
                        </span>
                      </div>
                      {thread.visitorPhone && (
                        <p className="text-[11px] text-blue-600 font-medium flex items-center gap-1 mt-0.5">
                          <Phone size={10} /> {thread.visitorPhone}
                        </p>
                      )}
                      <div className="flex items-center justify-between gap-2 mt-1">
                        <p
                          className={`text-xs truncate ${
                            hasUnread ? 'font-semibold text-slate-800' : 'text-slate-500'
                          }`}
                        >
                          {lastMessage
                            ? `${lastMessage.sender === 'receptionist' ? 'Bạn: ' : ''}${lastMessage.content}`
                            : 'Bắt đầu hội thoại'}
                        </p>
                        {hasUnread && (
                          <span className="min-w-5 h-5 px-1.5 rounded-full bg-[#2563EB] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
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
        </div>

        {/* RIGHT COLUMN: Active Conversation */}
        <div className="lg:col-span-8 flex flex-col min-h-0 bg-white">
          {activeThread ? (
            <>
              {/* Chat Header */}
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4 shrink-0 bg-white">
                <div className="flex items-center gap-3 min-w-0">
                  <PatientAvatar fullName={activeThread.visitorName} size="base" />
                  <div className="min-w-0">
                    <h2 className="font-bold text-slate-900 text-base truncate">
                      {activeThread.visitorName}
                    </h2>
                    <div className="flex items-center gap-3 text-xs text-slate-500 mt-0.5">
                      {activeThread.isRegisteredPatient ? (
                        <span className="inline-flex items-center gap-1 text-blue-600 font-semibold">
                          <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                          Tài khoản Bệnh nhân
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-600 font-medium">
                          <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                          Khách Landing Page
                        </span>
                      )}
                      {activeThread.visitorPhone && (
                        <span className="inline-flex items-center gap-1 text-slate-600 font-medium">
                          <Phone size={12} className="text-slate-400" />
                          {activeThread.visitorPhone}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <Link
                  href="/receptionist/appointments"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-50 text-[#2563EB] hover:bg-blue-100 text-xs font-semibold transition shrink-0"
                >
                  <CalendarPlus size={15} />
                  Xem lịch hẹn
                </Link>
              </div>

              {/* Messages List */}
              <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-[#F8FAFC]">
                {activeThread.messages.map((msg) => {
                  const isReceptionist = msg.sender === 'receptionist';
                  return (
                    <div
                      key={msg.id}
                      className={`flex items-end gap-2.5 max-w-[78%] ${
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
                        <span className="text-[11px] font-medium text-slate-400 px-1 mb-1">
                          {isReceptionist ? msg.senderName || 'Lễ tân' : activeThread.visitorName}
                        </span>
                        <div
                          className={`px-4 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap shadow-2xs ${
                            isReceptionist
                              ? 'bg-[#2563EB] text-white rounded-br-sm'
                              : 'bg-white text-slate-800 border border-slate-200/80 rounded-bl-sm'
                          }`}
                        >
                          {msg.content}
                        </div>
                        <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 mt-1 px-1">
                          <Clock size={10} />
                          {formatShortTime(msg.createdAt)}
                          {isReceptionist && <CheckCheck size={12} className="text-blue-500" />}
                        </span>
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {/* Quick Replies + Composer */}
              <div className="p-4 border-t border-slate-100 bg-white space-y-3 shrink-0">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 shrink-0 mr-1">
                    <Sparkles size={12} className="text-blue-500" /> Mẫu nhanh:
                  </span>
                  {QUICK_REPLIES.map((tpl, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setReplyText(tpl)}
                      className="text-xs px-3 py-1.5 rounded-full bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-[#2563EB] border border-slate-200 hover:border-blue-200 whitespace-nowrap transition cursor-pointer"
                    >
                      {tpl.length > 44 ? `${tpl.slice(0, 44)}…` : tpl}
                    </button>
                  ))}
                </div>

                <div className="flex items-end gap-2 bg-slate-50 border border-slate-200 rounded-2xl px-4 py-2 focus-within:border-[#2563EB] focus-within:bg-white focus-within:ring-2 focus-within:ring-blue-100 transition">
                  <textarea
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={handleKeyDown}
                    rows={1}
                    placeholder={`Nhập phản hồi cho ${activeThread.visitorName}... (Enter để gửi)`}
                    className="w-full bg-transparent resize-none text-sm text-slate-800 placeholder-slate-400 focus:outline-none py-1 max-h-28"
                  />
                  <button
                    type="button"
                    onClick={() => handleSendReply()}
                    disabled={!replyText.trim() || isSending}
                    className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-40 text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer"
                  >
                    {isSending ? <Loader2 size={16} className="animate-spin" /> : <Send size={15} />}
                    Gửi
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-3">
              <div className="w-16 h-16 rounded-full bg-blue-50 text-[#2563EB] flex items-center justify-center">
                <MessageSquare size={30} />
              </div>
              <h3 className="font-bold text-slate-900 text-lg">Chọn một cuộc trò chuyện</h3>
              <p className="text-sm text-slate-500 max-w-sm">
                Các câu hỏi về đặt lịch khám, chi phí hoặc BHYT từ khách hàng trên trang chủ sẽ hiển thị ở danh sách bên trái để lễ tân phản hồi ngay lập tức.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
