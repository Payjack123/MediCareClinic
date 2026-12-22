'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import { createNotification } from '@/app/actions/notifications';
import { ARRIVED_APPOINTMENT_STATUSES, getPatientInsuranceCoverage, syncPatientInvoices } from '@/lib/billing';
import { normalizeBookingDate, vietnamDateTime } from '@/lib/booking-utils';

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

    // Chỉ đồng bộ hóa đơn cho lịch hẹn đã được lễ tân xác nhận đến (Check-in)
    await syncPatientInvoices(patientId);

    // Lấy danh sách hóa đơn hợp lệ (ẩn các hóa đơn chưa thanh toán của lịch chưa Check-in)
    const finalInvoices = await prisma.invoice.findMany({
      where: {
        patientId,
        OR: [
          { status: 'Đã thanh toán' },
          { appointmentId: null },
          { appointment: { status: { in: [...ARRIVED_APPOINTMENT_STATUSES] } } },
        ],
      },
      include: {
        items: true,
        doctor: { include: { doctorProfile: true } },
        appointment: true
      },
      orderBy: { createdAt: 'desc' },
    });

    let paidCount = 0;
    let unpaidCount = 0;
    let totalExpense = 0;
    let overdueInvoice: any = null;

    const formattedInvoices = finalInvoices.map((inv, idx) => {
      let statusColor = 'text-yellow-700 bg-yellow-100 border-yellow-200';
      let uiStatus = inv.status;

      if (inv.status === 'Đã thanh toán') {
        statusColor = 'text-green-700 bg-green-100 border-green-200';
        paidCount++;
        totalExpense += inv.finalAmount;
      } else if (inv.status === 'Hủy') {
        statusColor = 'text-gray-500 bg-gray-100 border-gray-200';
      } else {
        unpaidCount++;
        if (idx === 0 && unpaidCount === 1) {
          overdueInvoice = {
            id: inv.invoiceCode,
            amount: inv.finalAmount.toLocaleString('vi-VN'),
          };
        }
      }

      const invoiceDate = inv.appointment?.bookingDate || inv.createdAt.toLocaleDateString('vi-VN');
      const policyDate = normalizeBookingDate(inv.appointment?.bookingDate || '') || vietnamDateTime(inv.createdAt).date;
      const insuranceInfo = getPatientInsuranceCoverage(patient.patientProfile, policyDate);

      return {
        id: inv.invoiceCode,
        rawId: inv.id,
        date: invoiceDate,
        dueDate: invoiceDate,
        facility: inv.appointment?.room || 'Phòng khám đa khoa MediCare',
        doctor: `BS. ${inv.doctor?.fullName || 'N/A'}`,
        specialty: inv.appointment?.specialty || 'Nội tổng quát',
        total: inv.totalAmount.toLocaleString('vi-VN'),
        insurance: inv.insuranceAmount.toLocaleString('vi-VN'),
        insurancePercent: insuranceInfo.coveragePercent,
        bhytCode: patient.patientProfile?.bhyt || '',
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
        paymentDate: inv.status === 'Đã thanh toán' ? `${invoiceDate} - 10:30` : 'Chưa có',
        paymentRef: inv.paymentRef || `VNPay-TXN${inv.id}9823`,
      };
    });

    const kpis = {
      totalInvoices: formattedInvoices.length,
      paidCount,
      unpaidCount,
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
    });

    if (!invoice) {
      await prisma.appointment.update({
        where: { id: rawId },
        data: { paymentStatus: 'ĐÃ THANH TOÁN', status: 'HOÀN THÀNH' },
      });
      return { success: true, message: 'Thanh toán viện phí thành công!' };
    }

    await prisma.invoice.update({
      where: { id: rawId },
      data: { status: 'Đã thanh toán', paymentDate: new Date(), paymentMethod: 'Tiền mặt' },
    });

    if (invoice.appointmentId) {
      await prisma.appointment.update({
        where: { id: invoice.appointmentId },
        data: { paymentStatus: 'ĐÃ THANH TOÁN', status: 'HOÀN THÀNH' },
      });
    }

    // Gửi thông báo thanh toán viện phí thành công
    await createNotification(
      invoice.patientId,
      'Thanh toán viện phí thành công',
      `Hóa đơn ${invoice.invoiceCode} với số tiền ${invoice.finalAmount.toLocaleString('vi-VN')} ₫ đã được thanh toán.`,
      'PAYMENT',
      '/patient/payments/history'
    );

    return { success: true, message: 'Thanh toán viện phí thành công!' };
  } catch (error) {
    console.error('Lỗi thanh toán hóa đơn:', error);
    return { success: false, message: 'Không thể xác nhận giao dịch lúc này' };
  }
}

// 3. GIẢ LẬP THANH TOÁN HÓA ĐƠN THÀNH CÔNG (Dành cho mock payment)
export async function mockConfirmPayment(paymentCode: string) {
  try {
    const invoice = await prisma.invoice.findUnique({ where: { invoiceCode: paymentCode } });
    if (!invoice) {
      return { success: false, message: 'Không tìm thấy hóa đơn phù hợp' };
    }

    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { status: 'Đã thanh toán', paymentDate: new Date(), paymentMethod: 'Chuyển khoản' }
    });
    if (invoice.appointmentId) {
      await prisma.appointment.update({
        where: { id: invoice.appointmentId },
        data: { paymentStatus: 'ĐÃ THANH TOÁN', status: 'HOÀN THÀNH' }
      });
    }

    // Gửi thông báo thanh toán chuyển khoản thành công
    await createNotification(
      invoice.patientId,
      'Thanh toán chuyển khoản thành công',
      `Hóa đơn ${invoice.invoiceCode} với số tiền ${invoice.finalAmount.toLocaleString('vi-VN')} ₫ đã được xác nhận thanh toán.`,
      'PAYMENT',
      '/patient/payments/history'
    );

    return { success: true };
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
      return { paid: true };
    }
    return { paid: false };
  } catch (error) {
    console.error('Lỗi kiểm tra trạng thái thanh toán:', error);
    return { paid: false };
  }
}