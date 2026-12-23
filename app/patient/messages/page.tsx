'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import {
  Send,
  RefreshCw,
  Clock,
  CalendarDays,
  Loader2,
  CheckCheck,
  ShieldCheck,
  Headset,
  Sparkles,
} from 'lucide-react';
import PatientSidebar from '@/app/patient/Sidebar';
import PatientAccount from '@/components/PatientAccount';
import NotificationBell from '@/components/NotificationBell';
import ReceptionistAvatar from '@/components/ReceptionistAvatar';
import PatientAvatar from '@/components/PatientAvatar';
import type { SupportChatMessage, SupportChatThread } from '@/lib/support-chat';

interface ChatIdentity {
  id: number;
  fullName: string;
  phone: string;
  role: string;
  patientCode: string | null;
  threadId: string;
}

const QUICK_QUESTIONS = [
  'Tôi muốn đặt lịch khám',
  'Hỏi về lịch hẹn sắp tới của tôi',
  'Tư vấn thủ tục & mức hưởng BHYT',
  'Hỏi về hóa đơn thanh toán viện phí',
];

function formatTime(iso: string): string {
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
    return d.toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function broadcastPatientUnread(unreadByVisitor: number) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('medicare:patient-chat-updated', { detail: { unreadByVisitor } })
    );
  }
}

export default function PatientMessagesPage() {
  const [identity, setIdentity] = useState<ChatIdentity | null>(null);
  const [messages, setMessages] = useState<SupportChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const prevCountRef = useRef<number>(0);

  const loadConversation = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const res = await fetch('/api/support-chat?markRead=1', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        setIdentity(data.identity || null);
        const thread = data.thread as SupportChatThread | null;
        setMessages(thread?.messages || []);
        broadcastPatientUnread(0);
      }
    } catch {
      if (!silent) setErrorMsg('Không thể tải cuộc trò chuyện. Vui lòng thử lại.');
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConversation(false);

    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadConversation(true);
      }
    }, 3000);

    return () => clearInterval(timer);
  }, [loadConversation]);

  useEffect(() => {
    if (messages.length !== prevCountRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      prevCountRef.current = messages.length;
    }
  }, [messages.length]);

  const handleSend = async (overrideText?: string) => {
    const content = (overrideText ?? input).trim();
    if (!content || isSending) return;

    setIsSending(true);
    setErrorMsg('');
    if (!overrideText) setInput('');

    try {
      const res = await fetch('/api/support-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success && data.thread) {
        if (data.identity) setIdentity(data.identity);
        setMessages(data.thread.messages || []);
        broadcastPatientUnread(0);
      } else {
        setErrorMsg(data.message || 'Không gửi được tin nhắn. Vui lòng thử lại.');
        if (!overrideText) setInput(content);
      }
    } catch {
      setErrorMsg('Lỗi kết nối mạng. Vui lòng thử lại hoặc gọi hotline 0941.298.865.');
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

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] font-sans text-gray-800 overflow-hidden">
      <PatientSidebar activePage="messages" />

      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* TOP HEADER */}
        <header className="h-20 bg-white/90 backdrop-blur-md border-b border-gray-200 flex items-center justify-between px-8 shrink-0 z-30">
          <div>
            <h1 className="text-xl font-black text-gray-900">Tin nhắn hỗ trợ Lễ tân</h1>
            <p className="text-xs text-gray-500 mt-0.5">
              Trao đổi trực tiếp với quầy lễ tân MediCare — đồng bộ lịch sử cùng trang chủ
            </p>
          </div>
          <div className="flex items-center gap-5">
            <NotificationBell />
            <PatientAccount fullName={identity?.fullName} />
          </div>
        </header>

        {/* CHAT CONTAINER */}
        <div className="flex-1 overflow-hidden p-6 md:p-8 flex flex-col">
          <div className="flex-1 max-w-5xl w-full mx-auto bg-white rounded-3xl border border-gray-200/80 shadow-sm overflow-hidden flex flex-col min-h-0">
            {/* Chat Header */}
            <div className="px-6 py-4 bg-gradient-to-r from-[#2563EB] to-blue-700 text-white flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="relative shrink-0">
                  <ReceptionistAvatar fullName="Lễ tân MediCare" size="sm" />
                  <span className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-400 border-2 border-blue-700 rounded-full"></span>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="font-bold text-base text-white truncate">Quầy Lễ tân MediCare</h2>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/15 text-[11px] font-semibold text-blue-50">
                      <Headset size={12} /> Trực tuyến
                    </span>
                  </div>
                  <p className="text-xs text-blue-100 truncate mt-0.5">
                    {identity ? (
                      <>
                        Tài khoản riêng tư: <strong>{identity.fullName}</strong>
                        {identity.patientCode ? ` (${identity.patientCode})` : ''}
                        {identity.phone ? ` • ${identity.phone}` : ''}
                      </>
                    ) : (
                      'Hỗ trợ đặt lịch khám, tra cứu hồ sơ, BHYT & viện phí'
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => loadConversation(false)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
                  title="Làm mới tin nhắn"
                >
                  <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
                </button>
                <Link
                  href="/patient/appointments"
                  className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-[#2563EB] hover:bg-blue-50 text-xs font-bold shadow-xs transition"
                >
                  <CalendarDays size={14} /> Đặt lịch khám
                </Link>
              </div>
            </div>

            {/* Privacy Notice Strip */}
            <div className="px-6 py-2 bg-blue-50/70 border-b border-blue-100 flex items-center justify-between text-xs text-blue-800 shrink-0">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <ShieldCheck size={14} className="text-[#2563EB] shrink-0" />
                Cuộc trò chuyện được gắn riêng với tài khoản của bạn và lưu trữ an toàn trên hệ thống.
              </span>
              <span className="hidden sm:inline text-[11px] text-blue-600 font-semibold">
                Hotline: 0941.298.865
              </span>
            </div>

            {/* Messages Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-[#F8FAFC]">
              {isLoading ? (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-gray-400">
                  <Loader2 size={28} className="animate-spin text-[#2563EB]" />
                  <p className="text-sm font-medium">Đang tải lịch sử trò chuyện...</p>
                </div>
              ) : (
                <>
                  {/* Lời chào mặc định */}
                  <div className="flex items-end gap-2.5 max-w-[78%]">
                    <ReceptionistAvatar fullName="Lễ tân MediCare" size="xs" />
                    <div className="bg-white text-gray-800 border border-gray-200/80 px-4 py-3 rounded-2xl rounded-bl-sm shadow-2xs text-sm leading-relaxed">
                      Xin chào <strong>{identity?.fullName || 'bạn'}</strong>! 👋 Quầy Lễ tân MediCare sẵn sàng giải đáp thắc mắc về lịch hẹn, kết quả khám, thủ tục BHYT hoặc thanh toán viện phí. Bạn cần hỗ trợ gì ạ?
                    </div>
                  </div>

                  {messages.map((msg) => {
                    const isPatient = msg.sender === 'visitor';
                    return (
                      <div
                        key={msg.id}
                        className={`flex items-end gap-2.5 max-w-[78%] ${
                          isPatient ? 'ml-auto flex-row-reverse' : 'mr-auto'
                        }`}
                      >
                        {isPatient ? (
                          <PatientAvatar fullName={identity?.fullName || msg.senderName} size="xs" />
                        ) : (
                          <ReceptionistAvatar fullName={msg.senderName || 'Lễ tân'} size="xs" />
                        )}

                        <div className={`flex flex-col ${isPatient ? 'items-end' : 'items-start'}`}>
                          <span className="text-[11px] font-medium text-gray-400 px-1 mb-1">
                            {isPatient ? 'Bạn' : msg.senderName || 'Lễ tân MediCare'}
                          </span>
                          <div
                            className={`px-4 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap shadow-2xs ${
                              isPatient
                                ? 'bg-[#2563EB] text-white rounded-br-sm'
                                : 'bg-white text-gray-800 border border-gray-200/80 rounded-bl-sm'
                            }`}
                          >
                            {msg.content}
                          </div>
                          <span className="inline-flex items-center gap-1 text-[10px] text-gray-400 mt-1 px-1">
                            <Clock size={10} />
                            {formatTime(msg.createdAt)}
                            {isPatient && <CheckCheck size={12} className="text-blue-500" />}
                          </span>
                        </div>
                      </div>
                    );
                  })}

                  {errorMsg && (
                    <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
                      {errorMsg}
                    </div>
                  )}

                  <div ref={messagesEndRef} />
                </>
              )}
            </div>

            {/* Quick Questions & Composer */}
            <div className="p-4 border-t border-gray-100 bg-white space-y-3 shrink-0">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-400 shrink-0 mr-1">
                  <Sparkles size={12} className="text-blue-500" /> Gợi ý nhanh:
                </span>
                {QUICK_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={isSending}
                    onClick={() => handleSend(q)}
                    className="text-xs px-3 py-1.5 rounded-full bg-gray-50 hover:bg-blue-50 text-gray-600 hover:text-[#2563EB] border border-gray-200 hover:border-blue-200 whitespace-nowrap transition cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>

              <div className="flex items-end gap-2 bg-gray-50 border border-gray-200 rounded-2xl px-4 py-2 focus-within:border-[#2563EB] focus-within:bg-white focus-within:ring-2 focus-within:ring-blue-100 transition">
                <textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  rows={1}
                  placeholder="Nhập tin nhắn gửi tới quầy lễ tân... (Enter để gửi)"
                  className="w-full bg-transparent resize-none text-sm text-gray-800 placeholder-gray-400 focus:outline-none py-1 max-h-28"
                />
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={!input.trim() || isSending}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-40 text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer"
                >
                  {isSending ? <Loader2 size={16} className="animate-spin" /> : <Send size={15} />}
                  Gửi
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
