import prisma from '@/lib/prisma';

export interface SupportChatMessage {
  id: string;
  sender: 'visitor' | 'receptionist';
  senderName: string;
  content: string;
  createdAt: string;
}

export interface SupportChatThread {
  id: string;
  visitorName: string;
  visitorPhone: string;
  isRegisteredPatient: boolean;
  createdAt: string;
  updatedAt: string;
  unreadByReceptionist: number;
  unreadByVisitor: number;
  messages: SupportChatMessage[];
}

interface ConversationRow {
  id: number | bigint;
  thread_id: string;
  visitor_name: string;
  visitor_phone: string | null;
  unread_by_receptionist: number | bigint;
  unread_by_visitor: number | bigint;
  created_at: Date | string;
  updated_at: Date | string;
}

interface MessageRow {
  id: number | bigint;
  conversation_id: number | bigint;
  sender_role: string;
  sender_name: string;
  content: string;
  created_at: Date | string;
}

export function sanitizeThreadId(rawId: string): string {
  const cleaned = (rawId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned || `web_${Date.now()}`;
}

export function getPatientThreadId(userId: number): string {
  return `patient_${userId}`;
}

export function isPatientThreadId(threadId: string): boolean {
  return /^patient_\d+$/.test(threadId);
}

function toIsoString(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function mapMessageRow(row: MessageRow): SupportChatMessage {
  return {
    id: String(row.id),
    sender: row.sender_role === 'receptionist' ? 'receptionist' : 'visitor',
    senderName:
      row.sender_name ||
      (row.sender_role === 'receptionist' ? 'Lễ tân MediCare' : 'Khách truy cập'),
    content: row.content,
    createdAt: toIsoString(row.created_at),
  };
}

function mapConversationRow(row: ConversationRow, messages: SupportChatMessage[]): SupportChatThread {
  return {
    id: row.thread_id,
    visitorName: row.visitor_name || 'Khách truy cập',
    visitorPhone: row.visitor_phone || '',
    isRegisteredPatient: isPatientThreadId(row.thread_id),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    unreadByReceptionist: Number(row.unread_by_receptionist || 0),
    unreadByVisitor: Number(row.unread_by_visitor || 0),
    messages,
  };
}

async function fetchConversationByThreadId(threadId: string): Promise<ConversationRow | null> {
  const rows = await prisma.$queryRaw<ConversationRow[]>`
    SELECT id, thread_id, visitor_name, visitor_phone, unread_by_receptionist, unread_by_visitor, created_at, updated_at
    FROM support_conversations
    WHERE thread_id = ${threadId}
    LIMIT 1
  `;
  return rows[0] ?? null;
}

async function fetchMessagesForSingleConversation(conversationId: number): Promise<SupportChatMessage[]> {
  const rows = await prisma.$queryRaw<MessageRow[]>`
    SELECT id, conversation_id, sender_role, sender_name, content, created_at
    FROM support_messages
    WHERE conversation_id = ${conversationId}
    ORDER BY created_at ASC, id ASC
  `;
  return rows.map(mapMessageRow);
}

async function fetchAllMessagesGrouped(): Promise<Map<number, SupportChatMessage[]>> {
  const grouped = new Map<number, SupportChatMessage[]>();
  const rows = await prisma.$queryRaw<MessageRow[]>`
    SELECT id, conversation_id, sender_role, sender_name, content, created_at
    FROM support_messages
    ORDER BY created_at ASC, id ASC
  `;

  for (const row of rows) {
    const convId = Number(row.conversation_id);
    const list = grouped.get(convId) ?? [];
    list.push(mapMessageRow(row));
    grouped.set(convId, list);
  }

  return grouped;
}

export async function getSupportChatThread(rawThreadId: string): Promise<SupportChatThread | null> {
  const threadId = sanitizeThreadId(rawThreadId);
  const conv = await fetchConversationByThreadId(threadId);
  if (!conv) return null;

  const messages = await fetchMessagesForSingleConversation(Number(conv.id));
  return mapConversationRow(conv, messages);
}

export async function listSupportChatThreads(): Promise<{
  threads: SupportChatThread[];
  totalUnread: number;
}> {
  const [convRows, grouped] = await Promise.all([
    prisma.$queryRaw<ConversationRow[]>`
      SELECT id, thread_id, visitor_name, visitor_phone, unread_by_receptionist, unread_by_visitor, created_at, updated_at
      FROM support_conversations
      ORDER BY updated_at DESC, id DESC
    `,
    fetchAllMessagesGrouped(),
  ]);

  if (convRows.length === 0) {
    return { threads: [], totalUnread: 0 };
  }

  const threads = convRows.map((conv) =>
    mapConversationRow(conv, grouped.get(Number(conv.id)) ?? [])
  );

  const totalUnread = threads.reduce((sum, t) => sum + (t.unreadByReceptionist || 0), 0);
  return { threads, totalUnread };
}

export async function sendVisitorMessage(params: {
  threadId: string;
  visitorName?: string;
  visitorPhone?: string;
  content: string;
}): Promise<SupportChatThread> {
  const threadId = sanitizeThreadId(params.threadId);
  const content = params.content.trim().slice(0, 2000);
  const now = new Date();

  let conv = await fetchConversationByThreadId(threadId);
  const cleanName = params.visitorName?.trim() || conv?.visitor_name || 'Khách truy cập';
  const cleanPhone = params.visitorPhone?.trim() || conv?.visitor_phone || null;

  if (!conv) {
    await prisma.$executeRaw`
      INSERT INTO support_conversations (
        thread_id, visitor_name, visitor_phone, unread_by_receptionist, unread_by_visitor, created_at, updated_at
      ) VALUES (
        ${threadId}, ${cleanName.slice(0, 100)}, ${cleanPhone ? cleanPhone.slice(0, 20) : null}, 1, 0, ${now}, ${now}
      )
    `;
    conv = await fetchConversationByThreadId(threadId);
  } else {
    await prisma.$executeRaw`
      UPDATE support_conversations
      SET visitor_name = ${cleanName.slice(0, 100)},
          visitor_phone = ${cleanPhone ? cleanPhone.slice(0, 20) : null},
          unread_by_receptionist = unread_by_receptionist + 1,
          unread_by_visitor = 0,
          updated_at = ${now}
      WHERE id = ${Number(conv.id)}
    `;
  }

  if (!conv) {
    throw new Error('Không thể khởi tạo cuộc trò chuyện trong cơ sở dữ liệu.');
  }

  const convId = Number(conv.id);
  await prisma.$executeRaw`
    INSERT INTO support_messages (conversation_id, sender_role, sender_name, content, created_at)
    VALUES (${convId}, 'visitor', ${cleanName.slice(0, 100)}, ${content}, ${now})
  `;

  const updatedThread = await getSupportChatThread(threadId);
  if (!updatedThread) {
    throw new Error('Không thể tải lại cuộc trò chuyện sau khi lưu.');
  }
  return updatedThread;
}

export async function sendReceptionistReply(params: {
  threadId: string;
  receptionistName: string;
  content: string;
}): Promise<SupportChatThread | null> {
  const threadId = sanitizeThreadId(params.threadId);
  const conv = await fetchConversationByThreadId(threadId);
  if (!conv) return null;

  const convId = Number(conv.id);
  const content = params.content.trim().slice(0, 2000);
  const senderName = (params.receptionistName.trim() || 'Lễ tân MediCare').slice(0, 100);
  const now = new Date();

  await prisma.$executeRaw`
    INSERT INTO support_messages (conversation_id, sender_role, sender_name, content, created_at)
    VALUES (${convId}, 'receptionist', ${senderName}, ${content}, ${now})
  `;

  await prisma.$executeRaw`
    UPDATE support_conversations
    SET unread_by_receptionist = 0,
        unread_by_visitor = unread_by_visitor + 1,
        updated_at = ${now}
    WHERE id = ${convId}
  `;

  return getSupportChatThread(threadId);
}

export async function markThreadReadByVisitor(rawThreadId: string): Promise<SupportChatThread | null> {
  const threadId = sanitizeThreadId(rawThreadId);
  const conv = await fetchConversationByThreadId(threadId);
  if (!conv) return null;

  if (Number(conv.unread_by_visitor) > 0) {
    await prisma.$executeRaw`
      UPDATE support_conversations
      SET unread_by_visitor = 0
      WHERE id = ${Number(conv.id)}
    `;
  }

  return getSupportChatThread(threadId);
}

export async function markThreadReadByReceptionist(rawThreadId: string): Promise<SupportChatThread | null> {
  const threadId = sanitizeThreadId(rawThreadId);
  const conv = await fetchConversationByThreadId(threadId);
  if (!conv) return null;

  if (Number(conv.unread_by_receptionist) > 0) {
    await prisma.$executeRaw`
      UPDATE support_conversations
      SET unread_by_receptionist = 0
      WHERE id = ${Number(conv.id)}
    `;
  }

  return getSupportChatThread(threadId);
}
