import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import prisma from '@/lib/prisma';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';
import {
  listSupportChatThreads,
  markThreadReadByReceptionist,
  sendReceptionistReply,
} from '@/lib/support-chat';

export const dynamic = 'force-dynamic';

async function resolveAuthenticatedReceptionist() {
  const cookieStore = await cookies();
  const signedToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(signedToken);

  if (session?.uid) {
    const user = await prisma.user.findUnique({
      where: { id: session.uid },
      select: { id: true, fullName: true, role: true, status: true },
    });
    if (user && (user.role === 'RECEPTIONIST' || user.role === 'ADMIN')) {
      return user;
    }
  }

  return null;
}

export async function GET(request: NextRequest) {
  try {
    const staff = await resolveAuthenticatedReceptionist();
    if (!staff) {
      return NextResponse.json({ success: false, message: 'Chưa đăng nhập lễ tân' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const summaryOnly = searchParams.get('summary') === '1';
    const { threads, totalUnread } = await listSupportChatThreads();

    if (summaryOnly) {
      return NextResponse.json({ success: true, totalUnread });
    }

    return NextResponse.json({ success: true, threads, totalUnread });
  } catch (error) {
    console.error('Error GET /api/support-chat/receptionist:', error);
    return NextResponse.json(
      { success: false, message: 'Không thể tải danh sách tin nhắn.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const staff = await resolveAuthenticatedReceptionist();
    if (!staff) {
      return NextResponse.json({ success: false, message: 'Chưa đăng nhập lễ tân' }, { status: 401 });
    }

    const body = await request.json();
    const threadId = typeof body.threadId === 'string' ? body.threadId.trim() : '';
    const action = typeof body.action === 'string' ? body.action : 'reply';

    if (!threadId) {
      return NextResponse.json({ success: false, message: 'Thiếu mã hội thoại.' }, { status: 400 });
    }

    if (action === 'markRead') {
      const thread = await markThreadReadByReceptionist(threadId);
      const { totalUnread } = await listSupportChatThreads();
      return NextResponse.json({ success: true, thread, totalUnread });
    }

    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) {
      return NextResponse.json({ success: false, message: 'Vui lòng nhập nội dung phản hồi.' }, { status: 400 });
    }

    const thread = await sendReceptionistReply({
      threadId,
      receptionistName: staff.fullName || 'Lễ tân MediCare',
      content,
    });

    if (!thread) {
      return NextResponse.json({ success: false, message: 'Không tìm thấy cuộc trò chuyện.' }, { status: 404 });
    }

    const { totalUnread } = await listSupportChatThreads();
    return NextResponse.json({ success: true, thread, totalUnread });
  } catch (error) {
    console.error('Error POST /api/support-chat/receptionist:', error);
    return NextResponse.json(
      { success: false, message: 'Không thể gửi phản hồi lúc này.' },
      { status: 500 }
    );
  }
}
