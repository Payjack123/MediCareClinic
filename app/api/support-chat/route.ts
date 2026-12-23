import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import prisma from '@/lib/prisma';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';
import {
  getPatientThreadId,
  getSupportChatThread,
  isPatientThreadId,
  markThreadReadByVisitor,
  sanitizeThreadId,
  sendVisitorMessage,
} from '@/lib/support-chat';

export const dynamic = 'force-dynamic';

async function resolveLoggedInUser() {
  const cookieStore = await cookies();
  const signedToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(signedToken);
  if (!session?.uid) return null;

  const user = await prisma.user.findUnique({
    where: { id: session.uid },
    select: {
      id: true,
      fullName: true,
      phone: true,
      role: true,
      status: true,
      patientProfile: { select: { patientCode: true } },
    },
  });

  if (!user || (user.status && user.status !== 'Hoạt động')) {
    return null;
  }

  return user;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const requestedThreadId = searchParams.get('threadId')?.trim() || '';
    const markRead = searchParams.get('markRead') === '1';

    const loggedInUser = await resolveLoggedInUser();

    // Phân quyền & cô lập hội thoại:
    // - Tài khoản đã đăng nhập luôn dùng đúng thread riêng `patient_<userId>` (không thể đọc trộm của bệnh nhân khác).
    // - Khách vãng lai chỉ được phép dùng thread `web_*`, bị chặn nếu cố truy cập `patient_*`.
    let effectiveThreadId = '';
    if (loggedInUser) {
      effectiveThreadId = getPatientThreadId(loggedInUser.id);
    } else {
      if (!requestedThreadId || isPatientThreadId(requestedThreadId)) {
        return NextResponse.json({
          success: true,
          identity: null,
          thread: null,
        });
      }
      effectiveThreadId = sanitizeThreadId(requestedThreadId);
    }

    const thread = markRead
      ? await markThreadReadByVisitor(effectiveThreadId)
      : await getSupportChatThread(effectiveThreadId);

    return NextResponse.json({
      success: true,
      identity: loggedInUser
        ? {
            id: loggedInUser.id,
            fullName: loggedInUser.fullName,
            phone: loggedInUser.phone || '',
            role: loggedInUser.role,
            patientCode: loggedInUser.patientProfile?.patientCode || null,
            threadId: effectiveThreadId,
          }
        : null,
      thread,
    });
  } catch (error) {
    console.error('Error GET /api/support-chat:', error);
    return NextResponse.json(
      { success: false, message: 'Không thể tải tin nhắn lúc này.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const requestedThreadId = typeof body.threadId === 'string' ? body.threadId.trim() : '';
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    const rawVisitorName = typeof body.visitorName === 'string' ? body.visitorName.trim() : undefined;
    const rawVisitorPhone = typeof body.visitorPhone === 'string' ? body.visitorPhone.trim() : undefined;

    if (!content) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng nhập nội dung tin nhắn.' },
        { status: 400 }
      );
    }

    const loggedInUser = await resolveLoggedInUser();

    let effectiveThreadId = '';
    let visitorName = rawVisitorName;
    let visitorPhone = rawVisitorPhone;

    if (loggedInUser) {
      // Tài khoản đã đăng nhập: luôn gắn cứng đúng mã hội thoại và tên/SĐT của chính tài khoản đó
      effectiveThreadId = getPatientThreadId(loggedInUser.id);
      visitorName = loggedInUser.fullName || rawVisitorName || `Bệnh nhân #${loggedInUser.id}`;
      visitorPhone = loggedInUser.phone || rawVisitorPhone || '';
    } else {
      if (!requestedThreadId) {
        return NextResponse.json(
          { success: false, message: 'Thiếu mã phiên trò chuyện.' },
          { status: 400 }
        );
      }
      if (isPatientThreadId(requestedThreadId)) {
        return NextResponse.json(
          { success: false, message: 'Không có quyền gửi tin vào hội thoại của tài khoản khác.' },
          { status: 403 }
        );
      }
      effectiveThreadId = sanitizeThreadId(requestedThreadId);
    }

    const thread = await sendVisitorMessage({
      threadId: effectiveThreadId,
      visitorName,
      visitorPhone,
      content,
    });

    return NextResponse.json({
      success: true,
      identity: loggedInUser
        ? {
            id: loggedInUser.id,
            fullName: loggedInUser.fullName,
            phone: loggedInUser.phone || '',
            role: loggedInUser.role,
            patientCode: loggedInUser.patientProfile?.patientCode || null,
            threadId: effectiveThreadId,
          }
        : null,
      thread,
    });
  } catch (error) {
    console.error('Error POST /api/support-chat:', error);
    return NextResponse.json(
      { success: false, message: 'Không thể gửi tin nhắn. Vui lòng thử lại.' },
      { status: 500 }
    );
  }
}
