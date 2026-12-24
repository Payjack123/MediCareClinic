'use client';

import React, { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import {
  Send, Bot, User, Sparkles, RotateCcw,
  Check, Copy, Stethoscope, HelpCircle,
  CalendarDays, WifiOff, AlertTriangle
} from 'lucide-react';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  source?: string;
  modelLabel?: string;
  isLiveAI?: boolean;
  groundedWithDb?: boolean;
  tip?: string;
  timestamp: string;
}

const WELCOME_MESSAGE: Message = {
  id: 'welcome',
  role: 'assistant',
  content: `Xin chào! Tôi là **Bác sĩ Trợ lý AI của Hệ thống Y tế MediCare** 🩺.

Tôi kết nối trực tiếp với dữ liệu cơ sở bệnh viện, phòng khám chuyên khoa và đội ngũ bác sĩ của MediCare để hỗ trợ bạn:
- **Phân tích triệu chứng & định hướng chuyên khoa** (kèm cảnh báo dấu hiệu nguy hiểm).
- **Giải đáp sử dụng thuốc an toàn**, chính sách BHYT và ý nghĩa chỉ số xét nghiệm.
- **Tra cứu bác sĩ, phòng khám, phí khám** và hướng dẫn [Đặt lịch khám trực tuyến](/landing/dat-lich).

Bạn đang cần tư vấn điều gì? Cứ nhắn tự nhiên như đang trò chuyện với bác sĩ nhé!`,
  timestamp: 'Vừa xong',
};

const DEFAULT_PROMPTS = [
  {
    icon: '🩺',
    title: 'Phân tích triệu chứng',
    prompt: 'Tôi bị đau nửa đầu bên phải nhói theo nhịp và buồn nôn 2 ngày nay, tôi nên làm gì?',
  },
  {
    icon: '👨‍⚕️',
    title: 'Tìm bác sĩ & phí khám',
    prompt: 'MediCare hiện có những cơ sở bệnh viện, chuyên khoa và bác sĩ nào, phí khám ra sao?',
  },
  {
    icon: '🛡️',
    title: 'Quyền lợi BHYT',
    prompt: 'Đi khám tại MediCare có được áp dụng BHYT không và mức hưởng hiện nay thế nào?',
  },
  {
    icon: '💊',
    title: 'Hỏi về thuốc an toàn',
    prompt: 'Thuốc hạ sốt Paracetamol nên uống cách nhau mấy tiếng và cần lưu ý gì?',
  },
];

function isSafeHref(href: string): 'internal' | 'external' | null {
  const trimmed = href.trim();
  if (trimmed.startsWith('/landing') || trimmed.startsWith('/patient')) {
    return 'internal';
  }
  if (/^https:\/\//i.test(trimmed)) {
    return 'external';
  }
  return null;
}

function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Khớp lần lượt: [label](url), **bold**, *italic*, `code`
  const tokenRegex = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*\n]+)\*|`([^`]+)`/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIndex = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const key = `${keyPrefix}-${tokenIndex++}`;
    if (match[1] !== undefined && match[2] !== undefined) {
      const label = match[1];
      const href = match[2];
      const hrefType = isSafeHref(href);
      if (hrefType === 'internal') {
        nodes.push(
          <Link
            key={key}
            href={href.trim()}
            className="inline-flex items-center font-semibold text-blue-600 hover:text-blue-800 underline decoration-blue-300 underline-offset-2 transition"
          >
            {label}
          </Link>
        );
      } else if (hrefType === 'external') {
        nodes.push(
          <a
            key={key}
            href={href.trim()}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-blue-600 hover:text-blue-800 underline decoration-blue-300 underline-offset-2 transition"
          >
            {label}
          </a>
        );
      } else {
        nodes.push(label);
      }
    } else if (match[3] !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold text-gray-900">
          {match[3]}
        </strong>
      );
    } else if (match[4] !== undefined) {
      nodes.push(
        <em key={key} className="italic text-gray-700">
          {match[4]}
        </em>
      );
    } else if (match[5] !== undefined) {
      nodes.push(
        <code key={key} className="px-1.5 py-0.5 bg-slate-100 text-slate-800 rounded text-xs font-mono">
          {match[5]}
        </code>
      );
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function FormattedAssistantMessage({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (!line) {
      i++;
      continue;
    }

    // Đường kẻ ngang Markdown (--- hoặc ***)
    if (/^(-{3,}|\*{3,})$/.test(line)) {
      blocks.push(<hr key={`hr-${i}`} className="my-2.5 border-gray-200/80" />);
      i++;
      continue;
    }

    // Cảnh báo đỏ / Red Flags bắt đầu bằng ⚠️
    if (line.startsWith('⚠️')) {
      const warningLines: string[] = [line.replace(/^⚠️\s*/, '')];
      i++;
      while (i < lines.length && lines[i].trim() !== '' && !lines[i].trim().startsWith('#')) {
        warningLines.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <div
          key={`warn-${i}`}
          className="my-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200/90 text-amber-950 text-xs sm:text-sm flex items-start gap-2.5"
        >
          <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            {warningLines.map((wl, idx) => (
              <p key={idx} className="leading-relaxed">
                {renderInlineMarkdown(wl, `warn-${i}-${idx}`)}
              </p>
            ))}
          </div>
        </div>
      );
      continue;
    }

    // Tiêu đề Markdown (##, ###)
    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      blocks.push(
        <h4 key={`h-${i}`} className="font-bold text-gray-900 text-sm sm:text-[15px] mt-3 mb-1">
          {renderInlineMarkdown(headingMatch[1], `h-${i}`)}
        </h4>
      );
      i++;
      continue;
    }

    // Danh sách gạch đầu dòng (- hoặc * hoặc •)
    if (/^[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-1.5 space-y-1.5 pl-4 list-disc marker:text-blue-500">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineMarkdown(item, `ul-${i}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Danh sách đánh số (1. 2. 3.)
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-1.5 space-y-1.5 pl-5 list-decimal marker:font-semibold marker:text-blue-600">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineMarkdown(item, `ol-${i}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Đoạn văn thông thường
    blocks.push(
      <p key={`p-${i}`} className="leading-relaxed">
        {renderInlineMarkdown(line, `p-${i}`)}
      </p>
    );
    i++;
  }

  return <div className="space-y-2">{blocks}</div>;
}

export default function MediCareAIChatbot() {
  const [messages, setMessages] = useState<Message[]>([WELCOME_MESSAGE]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [aiStatus, setAiStatus] = useState<{
    mode: 'ready' | 'live' | 'fallback';
    label: string;
    tip?: string;
  }>({
    mode: 'ready',
    label: 'Gemini AI • MediCare',
  });

  const chatContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const msgSeqRef = useRef(1);

  const nextMessageId = () => `msg-${msgSeqRef.current++}`;

  // Tự động cuộn xuống tin nhắn mới nhất trong khung chat
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTo({
        top: chatContainerRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [messages, isLoading]);

  // Tự động co giãn chiều cao textarea theo nội dung
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [input]);

  const handleSend = async (textToSend?: string) => {
    const content = (textToSend || input).trim();
    if (!content || isLoading) return;

    const userMsg: Message = {
      id: nextMessageId(),
      role: 'user',
      content,
      timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput('');
    setIsLoading(true);

    // Không gửi tin nhắn chào mừng mặc định lên API để giữ lịch sử bắt đầu từ user
    const payloadMessages = nextMessages
      .filter((m) => m.id !== 'welcome')
      .map((m) => ({ role: m.role, content: m.content }));

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: payloadMessages }),
      });

      if (!res.ok) {
        throw new Error('Lỗi máy chủ');
      }

      const data = await res.json();
      const isLive = Boolean(data.isLiveAI);
      const label = data.modelLabel || (isLive ? 'Google Gemini' : 'MediCare Engine');

      setAiStatus({
        mode: isLive ? 'live' : 'fallback',
        label: isLive ? label : 'Chế độ dự phòng',
        tip: data.tip,
      });

      const botMsg: Message = {
        id: nextMessageId(),
        role: 'assistant',
        content: data.reply || 'Xin lỗi, tôi chưa hiểu rõ câu hỏi. Bạn vui lòng thử lại nhé.',
        source: data.source,
        modelLabel: label,
        isLiveAI: isLive,
        groundedWithDb: Boolean(data.groundedWithDb),
        tip: data.tip,
        timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      };

      setMessages((prev) => [...prev, botMsg]);
    } catch {
      const errorMsg: Message = {
        id: nextMessageId(),
        role: 'assistant',
        content:
          '⚠️ Có lỗi kết nối khi xử lý câu trả lời. Vui lòng kiểm tra lại mạng hoặc thử gửi lại sau giây lát.',
        timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleResetChat = () => {
    setMessages([
      {
        ...WELCOME_MESSAGE,
        content:
          'Cuộc trò chuyện đã được làm mới! **Bác sĩ AI MediCare** đã sẵn sàng — bạn muốn tư vấn triệu chứng, thuốc, BHYT hay tìm bác sĩ / chuyên khoa nào?',
        timestamp: 'Vừa xong',
      },
    ]);
    setAiStatus({ mode: 'ready', label: 'Gemini AI • MediCare' });
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="w-full bg-white rounded-3xl shadow-2xl border border-gray-200 overflow-hidden flex flex-col h-[750px] relative">
      {/* 1. CHAT HEADER */}
      <div className="bg-gradient-to-r from-[#0f172a] via-[#1e293b] to-[#0f172a] text-white px-5 sm:px-6 py-4 flex items-center justify-between gap-3 border-b border-slate-800 z-10">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative shrink-0">
            <div className="w-11 h-11 bg-gradient-to-tr from-blue-600 to-indigo-500 rounded-2xl flex items-center justify-center shadow-lg shadow-blue-500/30">
              <Bot size={24} className="text-white" />
            </div>
            <span
              className={`absolute bottom-0 right-0 w-3.5 h-3.5 border-2 border-slate-900 rounded-full ${
                aiStatus.mode === 'fallback' ? 'bg-amber-400' : 'bg-emerald-500 animate-pulse'
              }`}
            ></span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-bold text-base sm:text-lg text-white truncate">
                Bác Sĩ Trợ Lý AI MediCare
              </h3>
              <span
                title={aiStatus.tip || 'Trợ lý AI kết nối dữ liệu thực tế của MediCare'}
                className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border flex items-center gap-1 ${
                  aiStatus.mode === 'fallback'
                    ? 'bg-amber-500/20 text-amber-200 border-amber-400/30'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
                }`}
              >
                {aiStatus.mode === 'fallback' ? (
                  <WifiOff size={11} className="text-amber-300" />
                ) : (
                  <Sparkles size={11} className="text-yellow-400" />
                )}
                {aiStatus.label}
              </span>
            </div>
            <p className="text-xs text-gray-400 truncate">
              Trực tuyến 24/7 • Tư vấn y khoa, tra cứu bác sĩ &amp; chuyên khoa MediCare
            </p>
          </div>
        </div>

        {/* Nút hành động */}
        <div className="flex items-center gap-2 shrink-0">
          <Link
            href="/landing/dat-lich"
            className="hidden sm:inline-flex px-3 py-1.5 text-white bg-blue-600 hover:bg-blue-500 rounded-xl transition items-center gap-1.5 text-xs font-semibold shadow-sm"
          >
            <CalendarDays size={14} />
            <span>Đặt lịch</span>
          </Link>
          <button
            onClick={handleResetChat}
            className="px-3 py-1.5 text-gray-300 hover:text-white bg-slate-800/80 hover:bg-slate-700 rounded-xl transition flex items-center gap-1.5 text-xs font-semibold border border-slate-700"
            title="Làm mới cuộc trò chuyện"
          >
            <RotateCcw size={14} />
            <span>Làm mới</span>
          </button>
        </div>
      </div>

      {/* 2. CHAT MESSAGES STREAM */}
      <div ref={chatContainerRef} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-[#f8fafc]/80">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex gap-3 max-w-[92%] sm:max-w-[82%] ${
              msg.role === 'user' ? 'ml-auto flex-row-reverse' : 'mr-auto'
            }`}
          >
            {/* Avatar */}
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${
                msg.role === 'user'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gradient-to-tr from-slate-900 to-indigo-900 text-blue-400 border border-slate-700'
              }`}
            >
              {msg.role === 'user' ? <User size={18} /> : <Stethoscope size={18} />}
            </div>

            {/* Bubble */}
            <div className="flex flex-col group min-w-0">
              <div
                className={`p-4 sm:p-5 rounded-2xl text-sm leading-relaxed relative shadow-sm ${
                  msg.role === 'user'
                    ? 'bg-gradient-to-r from-blue-600 to-blue-700 text-white rounded-tr-none whitespace-pre-wrap'
                    : 'bg-white text-gray-800 border border-gray-100 rounded-tl-none pr-9'
                }`}
              >
                {msg.role === 'user' ? (
                  msg.content
                ) : (
                  <FormattedAssistantMessage content={msg.content} />
                )}

                {/* Nút copy cho câu trả lời của AI */}
                {msg.role === 'assistant' && (
                  <button
                    onClick={() => handleCopy(msg.content, msg.id)}
                    className="absolute top-2.5 right-2.5 opacity-0 group-hover:opacity-100 p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-600 transition"
                    title="Sao chép câu trả lời"
                  >
                    {copiedId === msg.id ? <Check size={14} className="text-green-600" /> : <Copy size={14} />}
                  </button>
                )}
              </div>

              {/* Timestamp & info tag */}
              <div
                className={`flex items-center gap-2 mt-1 px-1 text-[11px] text-gray-400 ${
                  msg.role === 'user' ? 'justify-end' : 'justify-start'
                }`}
              >
                <span>{msg.timestamp}</span>
                {msg.role === 'assistant' && msg.source && (
                  <span className={msg.isLiveAI ? 'text-emerald-600 font-medium' : 'text-amber-600 font-medium'}>
                    • {msg.modelLabel || (msg.isLiveAI ? 'Google Gemini' : 'MediCare Engine')}
                    {msg.groundedWithDb ? ' • Dữ liệu MediCare' : ''}
                  </span>
                )}
              </div>
            </div>
          </div>
        ))}

        {/* Loading Indicator */}
        {isLoading && (
          <div className="flex gap-3 max-w-[80%] mr-auto items-center">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-blue-400 flex items-center justify-center shrink-0 border border-slate-700">
              <Bot size={18} className="animate-pulse" />
            </div>
            <div className="bg-white border border-gray-100 rounded-2xl rounded-tl-none p-4 shadow-sm flex items-center gap-3">
              <div className="flex gap-1.5">
                <span className="w-2 h-2 bg-blue-600 rounded-full animate-bounce [animation-delay:-0.3s]"></span>
                <span className="w-2 h-2 bg-blue-600 rounded-full animate-bounce [animation-delay:-0.15s]"></span>
                <span className="w-2 h-2 bg-blue-600 rounded-full animate-bounce"></span>
              </div>
              <span className="text-xs text-gray-500 font-medium">Bác sĩ AI đang phân tích và soạn câu trả lời...</span>
            </div>
          </div>
        )}

        {/* Gợi ý câu hỏi nhanh */}
        {messages.length === 1 && !isLoading && (
          <div className="pt-2">
            <p className="text-xs font-semibold text-gray-500 mb-3 flex items-center gap-1.5 uppercase tracking-wider">
              <HelpCircle size={14} className="text-blue-600" />
              Gợi ý câu hỏi bạn có thể thử ngay:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {DEFAULT_PROMPTS.map((item, idx) => (
                <button
                  key={idx}
                  onClick={() => handleSend(item.prompt)}
                  className="bg-white hover:bg-blue-50/60 border border-gray-200 hover:border-blue-300 p-3 rounded-2xl text-left transition-all group flex items-start gap-2.5 shadow-xs"
                >
                  <span className="text-lg shrink-0 mt-0.5">{item.icon}</span>
                  <div>
                    <h5 className="font-bold text-gray-900 text-xs group-hover:text-blue-700 transition">
                      {item.title}
                    </h5>
                    <p className="text-xs text-gray-500 line-clamp-1 mt-0.5">{item.prompt}</p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3. INPUT BAR */}
      <div className="p-4 bg-white border-t border-gray-200">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-end gap-2 bg-gray-50 border border-gray-200 rounded-2xl p-1.5 focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-transparent transition-all shadow-inner"
        >
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            placeholder="Nhập câu hỏi (VD: Đau đầu kéo dài 3 ngày nên khám khoa nào, bác sĩ nào giỏi tim mạch?)..."
            className="flex-1 bg-transparent px-3 py-2 text-sm text-gray-800 placeholder:text-gray-400 outline-none resize-none max-h-32"
          />

          <button
            type="submit"
            disabled={!input.trim() || isLoading}
            className="w-10 h-10 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-300 text-white rounded-xl flex items-center justify-center transition-all shadow-md shadow-blue-500/20 disabled:shadow-none shrink-0"
            title="Gửi câu hỏi (Enter)"
          >
            <Send size={18} />
          </button>
        </form>

        <div className="flex items-center justify-between text-[11px] text-gray-400 mt-2 px-1">
          <span>
            Nhấn <kbd className="font-mono bg-gray-100 px-1 py-0.5 rounded text-gray-600">Enter</kbd> để gửi,{' '}
            <kbd className="font-mono bg-gray-100 px-1 py-0.5 rounded text-gray-600">Shift + Enter</kbd> để xuống dòng
          </span>
          <span className="text-gray-400 italic">Thông tin AI chỉ mang tính tham khảo y khoa</span>
        </div>
      </div>
    </div>
  );
}
