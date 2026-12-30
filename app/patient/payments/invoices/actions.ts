'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { createNotification } from '@/app/actions/notifications';
import { notifyReceptionistsOfPatientPayment } from '@/lib/notification-helpers';
import {
  BILLABLE_APPOINTMENT_STATUSES,
  syncPatientInvoices,
} from '@/lib/billing';
import { getInvoiceBhytSnapshotsMap } from '@/lib/insurance-verification';
import { evaluateInvoiceDueStatus } from '@/lib/invoice-due';
import { vietnamDateTime } from '@/lib/booking-utils';
import { generateUniquePaymentRef, withUniqueCodeRetry } from '@/lib/code-generator';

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
    let overdueInvoice: any = null;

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
        if (dueEval.isOverdue) {
          statusColor = 'text-red-700 bg-red-100 border-red-200';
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

// 2. XÁC NHẬN THANH TOÁN HÓA ĐƠN
export async function confirmInvoicePayment(rawId: number) {
  try {
    const cookieStore = await cookies();
    const userIdStr = cookieStore.get('user_id')?.value;

    if (!userIdStr) {
      return { success: false, message: 'Chưa đăng nhập hệ thống' };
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
      await prisma.appointment.update({
        where: { id: rawId },
        data: { paymentStatus: 'ĐÃ THANH TOÁN', status: 'HOÀN THÀNH' },
      });
      return { success: true, message: 'Thanh toán viện phí thành công!' };
    }

    const paymentDate = new Date();
    const paymentRef = invoice.paymentRef
      ? (await prisma.invoice.update({
          where: { id: rawId },
          data: {
            status: 'Đã thanh toán',
            paymentDate,
            paymentMethod: 'Tiền mặt',
            paymentRef: invoice.paymentRef,
          },
        }), invoice.paymentRef)
      : await withUniqueCodeRetry(
          (attempt) => generateUniquePaymentRef(prisma, invoice.id, attempt),
          async (ref) => {
            await prisma.invoice.update({
              where: { id: rawId },
              data: {
                status: 'Đã thanh toán',
                paymentDate,
                paymentMethod: 'Tiền mặt',
                paymentRef: ref,
              },
            });
            return ref;
          },
          'paymentRef'
        );

    if (invoice.appointmentId) {
      await prisma.appointment.update({
        where: { id: invoice.appointmentId },
        data: { paymentStatus: 'ĐÃ THANH TOÁN', status: 'HOÀN THÀNH' },
      });
    }

    // Gửi thông báo thanh toán viện phí thành công cho Bệnh nhân & Lễ tân
    await Promise.all([
      createNotification(
        invoice.patientId,
        'Thanh toán viện phí thành công',
        `Hóa đơn ${invoice.invoiceCode} (Mã biên lai: ${paymentRef}) với số tiền ${invoice.finalAmount.toLocaleString('vi-VN')} ₫ đã được thanh toán.`,
        'PAYMENT',
        `/patient/payments/invoices/details?id=${invoice.invoiceCode}`
      ),
      notifyReceptionistsOfPatientPayment({
        patientName: invoice.patient?.fullName || 'Bệnh nhân',
        patientCode: invoice.patient?.patientProfile?.patientCode,
        invoiceCode: invoice.invoiceCode,
        paymentRef,
        finalAmount: invoice.finalAmount,
        paymentMethod: 'Tiền mặt',
      }),
    ]);

    revalidatePath('/receptionist/dashboard');
    revalidatePath('/receptionist/fee');
    revalidatePath('/receptionist/invoices');
    revalidatePath('/receptionist/reports');

    return {
      success: true,
      message: 'Thanh toán viện phí thành công!',
      data: {
        invoiceCode: invoice.invoiceCode,
        paymentRef,
        paymentDate: formatVietnamDateTime(paymentDate),
        paymentMethod: 'Thanh toán tại quầy (Tiền mặt)',
        finalAmount: invoice.finalAmount,
      },
    };
  } catch (error) {
    console.error('Lỗi thanh toán hóa đơn:', error);
    return { success: false, message: 'Không thể xác nhận giao dịch lúc này' };
  }
}

// 3. GIẢ LẬP THANH TOÁN HÓA ĐƠN THÀNH CÔNG (Dành cho mock payment)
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

    const paymentDate = new Date();
    const paymentRef = invoice.paymentRef
      ? (await prisma.invoice.update({
          where: { id: invoice.id },
          data: {
            status: 'Đã thanh toán',
            paymentDate,
            paymentMethod: 'Chuyển khoản',
            paymentRef: invoice.paymentRef,
          }
        }), invoice.paymentRef)
      : await withUniqueCodeRetry(
          (attempt) => generateUniquePaymentRef(prisma, invoice.id, attempt),
          async (ref) => {
            await prisma.invoice.update({
              where: { id: invoice.id },
              data: {
                status: 'Đã thanh toán',
                paymentDate,
                paymentMethod: 'Chuyển khoản',
                paymentRef: ref,
              }
            });
            return ref;
          },
          'paymentRef'
        );
    if (invoice.appointmentId) {
      await prisma.appointment.update({
        where: { id: invoice.appointmentId },
        data: { paymentStatus: 'ĐÃ THANH TOÁN', status: 'HOÀN THÀNH' }
      });
    }

    // Gửi thông báo thanh toán chuyển khoản thành công cho Bệnh nhân & Lễ tân
    await Promise.all([
      createNotification(
        invoice.patientId,
        'Thanh toán chuyển khoản thành công',
        `Hóa đơn ${invoice.invoiceCode} (Mã biên lai: ${paymentRef}) với số tiền ${invoice.finalAmount.toLocaleString('vi-VN')} ₫ đã được xác nhận thanh toán.`,
        'PAYMENT',
        `/patient/payments/invoices/details?id=${invoice.invoiceCode}`
      ),
      notifyReceptionistsOfPatientPayment({
        patientName: invoice.patient?.fullName || 'Bệnh nhân',
        patientCode: invoice.patient?.patientProfile?.patientCode,
        invoiceCode: invoice.invoiceCode,
        paymentRef,
        finalAmount: invoice.finalAmount,
        paymentMethod: 'Chuyển khoản',
      }),
    ]);

    revalidatePath('/receptionist/dashboard');
    revalidatePath('/receptionist/fee');
    revalidatePath('/receptionist/invoices');
    revalidatePath('/receptionist/reports');

    return {
      success: true,
      data: {
        invoiceCode: invoice.invoiceCode,
        paymentRef,
        paymentDate: formatVietnamDateTime(paymentDate),
        paymentMethod: 'Chuyển khoản ngân hàng',
        finalAmount: invoice.finalAmount,
      },
    };
  } catch (error) {
    console.error('Lỗi xác nhận thanh toán hóa đơn:', error);
    return { success: false, message: 'Đã xảy ra lỗi' };
  }
}

// 4. KIỂM TRA TRẠNG THÁI THANH TOÁN HÓA ĐƠN
export async function checkPayment(code: string) {
  try {
    if (!code) return { paid: false };

    const invoice = await prisma.invoice.findUnique({ where: { invoiceCode: code } });
    if (invoice && invoice.status === 'Đã thanh toán') {
      return {
        paid: true,
        data: {
          invoiceCode: invoice.invoiceCode,
          paymentRef: invoice.paymentRef || generatePaymentReceiptCode(invoice.id),
          paymentDate: formatVietnamDateTime(invoice.paymentDate || new Date()),
          paymentMethod: invoice.paymentMethod === 'Tiền mặt'
            ? 'Thanh toán tại quầy (Tiền mặt)'
            : 'Chuyển khoản ngân hàng',
          finalAmount: invoice.finalAmount,
        },
      };
    }
    return { paid: false };
  } catch (error) {
    console.error('Lỗi kiểm tra trạng thái thanh toán:', error);
    return { paid: false };
  }
}