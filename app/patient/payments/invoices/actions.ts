'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { createNotification } from '@/app/actions/notifications';
import { notifyReceptionistsOfPaymentRequest } from '@/lib/notification-helpers';
import {
  BILLABLE_APPOINTMENT_STATUSES,
  syncPatientInvoices,
} from '@/lib/billing';
import { getInvoiceBhytSnapshotsMap } from '@/lib/insurance-verification';
import {
  AWAITING_CONFIRMATION_INVOICE_STATUS,
  evaluateInvoiceDueStatus,
} from '@/lib/invoice-due';
import { vietnamDateTime } from '@/lib/booking-utils';

function generatePaymentReceiptCode(invoiceId: number): string {
  const vn = vietnamDateTime();
  const compactDate = vn.date.replace(/-/g, '').slice(2); // YYMMDD
  const suffix = `${String(invoiceId).padStart(3, '0')}${Math.floor(100 + Math.random() * 900)}`;
  return `BL-${compactDate}-${suffix}`;
}

function formatVietnamDateTime(date?: Date | null): string {
  if (!date) return 'Chưa có';
  return new Date(date).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
}

// 1. TỔNG HỢP DANH SÁCH HÓA ĐƠN & CHI PHÍ TỪ TIDB
export async function getPatientBillingData() {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;

    if (!userIdStr) {
      return { success: false, message: 'Chưa đăng nhập hệ thống' };
    }

    const patientId = parseInt(userIdStr, 10);

    const patient = await prisma.user.findUnique({
      where: { id: patientId },
      include: {
        patientProfile: true,
      },
    });

    if (!patient) {
      return { success: false, message: 'Không tìm thấy thông tin bệnh nhân' };
    }

    // Đồng bộ hóa đơn cho các lượt khám đã được bác sĩ HOÀN THÀNH + tự động kiểm tra quá hạn 3 ngày
    await syncPatientInvoices(patientId);

    // Lấy danh sách hóa đơn hợp lệ (đã thanh toán, đã hủy để đối soát, hoặc thuộc lượt khám bác sĩ đã HOÀN THÀNH)
    const finalInvoices = await prisma.invoice.findMany({
      where: {
        patientId,
        OR: [
          { status: { in: ['Đã thanh toán', 'Đã hủy', 'Hủy'] } },
          { appointmentId: null },
          { appointment: { status: { in: [...BILLABLE_APPOINTMENT_STATUSES] } } },
        ],
      },
      include: {
        items: true,
        doctor: { include: { doctorProfile: true } },
        appointment: true
      },
      orderBy: { createdAt: 'desc' },
    });

    const snapshotMap = await getInvoiceBhytSnapshotsMap(finalInvoices.map((i) => i.id));
    const now = new Date();
    let paidCount = 0;
    let unpaidCount = 0;
    let overdueCount = 0;
    let totalExpense = 0;
    let overdueInvoice: {
      id: string;
      amount: string;
      dueDate: string;
      dueDateTime: string;
      overdueDays: number;
    } | null = null;

    const formattedInvoices = finalInvoices.map((inv) => {
      const dueEval = evaluateInvoiceDueStatus(inv.createdAt, inv.status, now);
      let statusColor = 'text-orange-700 bg-orange-100 border-orange-200';
      const uiStatus = dueEval.effectiveStatus;

      if (inv.status === 'Đã thanh toán') {
        statusColor = 'text-green-700 bg-green-100 border-green-200';
        paidCount++;
        totalExpense += inv.finalAmount;
      } else if (inv.status === 'Hủy' || inv.status === 'Đã hủy') {
        statusColor = 'text-gray-500 bg-gray-100 border-gray-200';
      } else {
        unpaidCount++;
        if (dueEval.isAwaitingConfirmation) {
          statusColor = 'text-blue-700 bg-blue-100 border-blue-200';
        }
        if (dueEval.isOverdue) {
          if (!dueEval.isAwaitingConfirmation) {
            statusColor = 'text-red-700 bg-red-100 border-red-200';
          }
          overdueCount++;
          if (!overdueInvoice) {
            overdueInvoice = {
              id: inv.invoiceCode,
              amount: inv.finalAmount.toLocaleString('vi-VN'),
              dueDate: dueEval.dueDate,
              dueDateTime: dueEval.dueDateTime,
              overdueDays: dueEval.overdueDays,
            };
          }
        }
      }

      const lockedSnapshot = snapshotMap.get(inv.id);
      const appliedPercent =
        lockedSnapshot?.applied
          ? lockedSnapshot.coveragePercent
          : inv.totalAmount > 0 && inv.insuranceAmount > 0
            ? Math.min(100, Math.round((inv.insuranceAmount / inv.totalAmount) * 100))
            : 0;

      return {
        id: inv.invoiceCode,
        rawId: inv.id,
        date: dueEval.issuedDate,
        dueDate: dueEval.dueDate,
        dueDateTime: dueEval.dueDateTime,
        isAwaitingConfirmation: dueEval.isAwaitingConfirmation,
        isOverdue: dueEval.isOverdue,
        overdueDays: dueEval.overdueDays,
        remainingDays: dueEval.remainingDays,
        facility: inv.appointment?.room || 'Phòng khám đa khoa MediCare',
        doctor: `BS. ${inv.doctor?.fullName || 'N/A'}`,
        specialty: inv.appointment?.specialty || 'Nội tổng quát',
        total: inv.totalAmount.toLocaleString('vi-VN'),
        insurance: inv.insuranceAmount.toLocaleString('vi-VN'),
        insurancePercent: appliedPercent,
        bhytCode: lockedSnapshot?.cardNumber || (inv.insuranceAmount > 0 ? patient.patientProfile?.bhyt || '' : ''),
        final: inv.finalAmount.toLocaleString('vi-VN'),
        finalRaw: inv.finalAmount,
        status: uiStatus,
        statusColor,
        details: inv.items.map(item => ({
          name: item.name,
          price: item.price.toLocaleString('vi-VN'),
          quantity: item.quantity || 1,
          total: (item.total || item.price * (item.quantity || 1)).toLocaleString('vi-VN'),
        })),
        paymentDate: inv.status === 'Đã thanh toán'
          ? (inv.paymentDate ? formatVietnamDateTime(inv.paymentDate) : dueEval.issuedDate)
          : 'Chưa có',
        requestedAt: dueEval.isAwaitingConfirmation ? formatVietnamDateTime(inv.updatedAt) : null,
        paymentMethod: inv.paymentMethod || null,
        paymentRef: inv.paymentRef || null,
      };
    });

    const kpis = {
      totalInvoices: formattedInvoices.length,
      paidCount,
      unpaidCount,
      overdueCount,
      totalExpense: totalExpense.toLocaleString('vi-VN'),
      overdueInvoice,
    };

    return {
      success: true,
      data: {
        patientInfo: {
          name: patient.fullName,
          code: patient.patientProfile?.patientCode || `BN${patient.id.toString().padStart(4, '0')}`,
          avatar: patient.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(patient.fullName)}&background=2563EB&color=fff`,
          dob: patient.dob ? (patient.dob.includes('-') ? patient.dob.split('-').reverse().join('/') : patient.dob) : 'Chưa cập nhật',
        },
        invoices: formattedInvoices,
        kpis,
      },
    };
  } catch (error) {
    console.error('Lỗi khi lấy dữ liệu viện phí:', error);
    return { success: false, message: 'Lỗi hệ thống khi tải hóa đơn' };
  }
}

async function notifyPatientPendingConfirmation(params: {
  patientId: number;
  invoiceCode: string;
  finalAmount: number;
  isBankTransfer: boolean;
}) {
  const link = `/patient/payments/invoices/checkout?id=${encodeURIComponent(params.invoiceCode)}`;
  const title = params.isBankTransfer
    ? 'Vui lòng đến quầy lễ tân xác nhận chuyển khoản'
    : 'Vui lòng đến quầy lễ tân xác nhận thanh toán';
  const amountText = params.finalAmount.toLocaleString('vi-VN');
  const message = params.isBankTransfer
    ? `Bạn đã báo muốn chuyển khoản ${amountText} ₫ cho hóa đơn ${params.invoiceCode}. Vui lòng đến quầy lễ tân để đối chiếu giao dịch và hoàn tất thanh toán.`
    : `Bạn đã đăng ký thanh toán tại quầy (${amountText} ₫) cho hóa đơn ${params.invoiceCode}. Vui lòng đến quầy lễ tân để thanh toán và nhận biên lai xác nhận.`;

  const existingUnread = await prisma.notification.findFirst({
    where: {
      userId: params.patientId,
      type: 'PAYMENT',
      isRead: false,
      link,
    },
    select: { id: true },
  });

  if (existingUnread) {
    await prisma.notification.update({
      where: { id: existingUnread.id },
      data: { title, message, createdAt: new Date() },
    });
    return;
  }

  await createNotification(params.patientId, title, message, 'PAYMENT', link);
}

function revalidatePaymentConfirmationPaths() {
  revalidatePath('/patient/payments/invoices/pending');
  revalidatePath('/patient/payments/invoices/checkout');
  revalidatePath('/patient/payments/invoices/details');
  revalidatePath('/patient/payments/history');
  revalidatePath('/patient/notifications');
  revalidatePath('/patient/dashboard');
  revalidatePath('/receptionist/dashboard');
  revalidatePath('/receptionist/fee');
  revalidatePath('/receptionist/invoices');
  revalidatePath('/receptionist/notifications');
  revalidatePath('/receptionist/reports');
}

// 2. BỆNH NHÂN GỬI YÊU CẦU XÁC NHẬN THANH TOÁN TẠI QUẦY LỄ TÂN
// Tuyệt đối KHÔNG tự động chuyển 'Đã thanh toán' khi lễ tân chưa đối chiếu & xác nhận thực tế.
export async function confirmInvoicePayment(
  rawId: number,
  method: 'BANK' | 'COUNTER' = 'COUNTER'
) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;

    if (!userIdStr) {
      return { success: false, message: 'Chưa đăng nhập hệ thống' };
    }

    const patientId = parseInt(userIdStr, 10);
    if (!Number.isSafeInteger(patientId) || patientId <= 0) {
      return { success: false, message: 'Phiên đăng nhập không hợp lệ' };
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id: rawId },
      include: {
        patient: {
          select: {
            fullName: true,
            patientProfile: { select: { patientCode: true } },
          },
        },
      },
    });

    if (!invoice) {
      return { success: false, message: 'Không tìm thấy hóa đơn phù hợp' };
    }

    if (invoice.patientId !== patientId) {
      return { success: false, message: 'Bạn không có quyền thao tác trên hóa đơn này' };
    }

    if (invoice.status === 'Đã thanh toán' || invoice.status === 'ĐÃ THANH TOÁN') {
      return { success: false, message: 'Hóa đơn này đã được thanh toán hoàn tất.' };
    }

    if (invoice.status === 'Hủy' || invoice.status === 'Đã hủy') {
      return { success: false, message: 'Hóa đơn này đã bị hủy, không thể thanh toán.' };
    }

    const isBankTransfer = method === 'BANK';
    const paymentMethodDb = isBankTransfer ? 'Chuyển khoản' : 'Tiền mặt';
    const paymentMethodDisplay = isBankTransfer
      ? 'Chuyển khoản ngân hàng'
      : 'Thanh toán tại quầy (Tiền mặt)';
    const requestedAt = new Date();

    await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        status: AWAITING_CONFIRMATION_INVOICE_STATUS,
        paymentMethod: paymentMethodDb,
      },
    });

    // Thông báo cho toàn bộ Lễ tân đang hoạt động + nhắc Bệnh nhân đến quầy lễ tân xác nhận
    await Promise.all([
      notifyReceptionistsOfPaymentRequest({
        patientName: invoice.patient?.fullName || 'Bệnh nhân',
        patientCode: invoice.patient?.patientProfile?.patientCode,
        invoiceCode: invoice.invoiceCode,
        finalAmount: invoice.finalAmount,
        paymentMethod: paymentMethodDb,
      }),
      notifyPatientPendingConfirmation({
        patientId: invoice.patientId,
        invoiceCode: invoice.invoiceCode,
        finalAmount: invoice.finalAmount,
        isBankTransfer,
      }),
    ]);

    revalidatePaymentConfirmationPaths();

    return {
      success: true,
      awaitingConfirmation: true,
      message:
        'Đã gửi yêu cầu xác nhận thanh toán đến lễ tân. Vui lòng đến quầy lễ tân để hoàn tất.',
      data: {
        invoiceCode: invoice.invoiceCode,
        paymentMethod: paymentMethodDisplay,
        requestedAt: formatVietnamDateTime(requestedAt),
        finalAmount: invoice.finalAmount,
        status: AWAITING_CONFIRMATION_INVOICE_STATUS,
      },
    };
  } catch (error) {
    console.error('Lỗi gửi yêu cầu xác nhận thanh toán hóa đơn:', error);
    return { success: false, message: 'Không thể gửi yêu cầu xác nhận lúc này' };
  }
}

// 3. GIẢ LẬP BỆNH NHÂN BÁO ĐÃ CHUYỂN KHOẢN QUA QR (Chuyển sang Chờ lễ tân xác nhận)
export async function mockConfirmPayment(paymentCode: string) {
  try {
    const invoice = await prisma.invoice.findUnique({
      where: { invoiceCode: paymentCode },
      include: {
        patient: {
          select: {
            fullName: true,
            patientProfile: { select: { patientCode: true } },
          },
        },
      },
    });
    if (!invoice) {
      return { success: false, message: 'Không tìm thấy hóa đơn phù hợp' };
    }

    if (invoice.status === 'Hủy' || invoice.status === 'Đã hủy') {
      return { success: false, message: 'Hóa đơn này đã bị hủy, không thể thanh toán.' };
    }

    if (invoice.status === 'Đã thanh toán' || invoice.status === 'ĐÃ THANH TOÁN') {
      return {
        success: true,
        alreadyPaid: true,
        awaitingConfirmation: false,
        message: 'Hóa đơn này đã được lễ tân xác nhận thanh toán.',
        data: {
          invoiceCode: invoice.invoiceCode,
          paymentRef: invoice.paymentRef || generatePaymentReceiptCode(invoice.id),
          paymentDate: formatVietnamDateTime(invoice.paymentDate || new Date()),
          paymentMethod: 'Chuyển khoản ngân hàng',
          finalAmount: invoice.finalAmount,
          status: invoice.status,
        },
      };
    }

    const requestedAt = new Date();
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        status: AWAITING_CONFIRMATION_INVOICE_STATUS,
        paymentMethod: 'Chuyển khoản',
      },
    });

    await Promise.all([
      notifyReceptionistsOfPaymentRequest({
        patientName: invoice.patient?.fullName || 'Bệnh nhân',
        patientCode: invoice.patient?.patientProfile?.patientCode,
        invoiceCode: invoice.invoiceCode,
        finalAmount: invoice.finalAmount,
        paymentMethod: 'Chuyển khoản',
      }),
      notifyPatientPendingConfirmation({
        patientId: invoice.patientId,
        invoiceCode: invoice.invoiceCode,
        finalAmount: invoice.finalAmount,
        isBankTransfer: true,
      }),
    ]);

    revalidatePaymentConfirmationPaths();

    return {
      success: true,
      awaitingConfirmation: true,
      message:
        'Đã gửi thông báo chuyển khoản đến quầy lễ tân. Vui lòng đến quầy lễ tân để xác nhận hoàn tất thanh toán.',
      data: {
        invoiceCode: invoice.invoiceCode,
        paymentMethod: 'Chuyển khoản ngân hàng',
        requestedAt: formatVietnamDateTime(requestedAt),
        finalAmount: invoice.finalAmount,
        status: AWAITING_CONFIRMATION_INVOICE_STATUS,
      },
    };
  } catch (error) {
    console.error('Lỗi gửi yêu cầu xác nhận chuyển khoản:', error);
    return { success: false, message: 'Đã xảy ra lỗi' };
  }
}

// 4. KIỂM TRA TRẠNG THÁI THANH TOÁN HÓA ĐƠN
export async function checkPayment(code: string) {
  try {
    if (!code) return { paid: false, awaitingConfirmation: false, status: '' };

    const invoice = await prisma.invoice.findUnique({ where: { invoiceCode: code } });
    if (!invoice) {
      return { paid: false, awaitingConfirmation: false, status: '' };
    }

    if (invoice.status === 'Đã thanh toán' || invoice.status === 'ĐÃ THANH TOÁN') {
      return {
        paid: true,
        awaitingConfirmation: false,
        status: invoice.status,
        data: {
          invoiceCode: invoice.invoiceCode,
          paymentRef: invoice.paymentRef || generatePaymentReceiptCode(invoice.id),
          paymentDate: formatVietnamDateTime(invoice.paymentDate || new Date()),
          paymentMethod: invoice.paymentMethod === 'Tiền mặt'
            ? 'Thanh toán tại quầy (Tiền mặt)'
            : invoice.paymentMethod || 'Chuyển khoản ngân hàng',
          finalAmount: invoice.finalAmount,
        },
      };
    }

    if (invoice.status === AWAITING_CONFIRMATION_INVOICE_STATUS) {
      return {
        paid: false,
        awaitingConfirmation: true,
        status: invoice.status,
        pendingData: {
          invoiceCode: invoice.invoiceCode,
          paymentMethod: invoice.paymentMethod === 'Chuyển khoản'
            ? 'Chuyển khoản ngân hàng'
            : 'Thanh toán tại quầy (Tiền mặt)',
          requestedAt: formatVietnamDateTime(invoice.updatedAt),
          finalAmount: invoice.finalAmount,
        },
      };
    }

    return {
      paid: false,
      awaitingConfirmation: false,
      status: invoice.status,
    };
  } catch (error) {
    console.error('Lỗi kiểm tra trạng thái thanh toán:', error);
    return { paid: false, awaitingConfirmation: false, status: '' };
  }
}