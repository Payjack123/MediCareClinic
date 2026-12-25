'use server';

import prisma from '@/lib/prisma';
import { cookies } from 'next/headers';
import {
  generateUniqueServiceCode,
  isUniqueConstraintError,
  normalizeCodeInput,
  withUniqueCodeRetry,
} from '@/lib/code-generator';

const DEFAULT_SERVICES = [
  { serviceCode: 'DV001', name: 'Khám tổng quát', type: 'Khám bệnh', departmentCode: 'NTQ001', departmentName: 'Nội tổng quát', price: 200000, hasBHYT: true, duration: '20 phút', status: 'Hoạt động', description: 'Khám sức khỏe tổng quát' },
  { serviceCode: 'DV002', name: 'Xét nghiệm máu', type: 'Xét nghiệm', departmentCode: 'NTQ001', departmentName: 'Nội tổng quát', price: 150000, hasBHYT: true, duration: '15 phút', status: 'Hoạt động', description: 'Công thức máu cơ bản' },
  { serviceCode: 'DV003', name: 'Siêu âm', type: 'Chẩn đoán hình ảnh', departmentCode: 'NKH001', departmentName: 'Ngoại khoa', price: 300000, hasBHYT: false, duration: '30 phút', status: 'Hoạt động', description: 'Siêu âm ổ bụng' },
  { serviceCode: 'DV004', name: 'Nội soi dạ dày', type: 'Thủ thuật', departmentCode: 'NTQ001', departmentName: 'Nội tổng quát', price: 500000, hasBHYT: false, duration: '45 phút', status: 'Tạm dừng', description: 'Nội soi dạ dày gây mê' },
];

function formatService(s: {
  id: number;
  serviceCode: string;
  name: string;
  type: string;
  departmentId: number | null;
  departmentCode: string | null;
  departmentName: string;
  price: number;
  hasBHYT: boolean;
  duration: string | null;
  status: string;
  description: string | null;
  department?: { id: number; departmentCode: string | null; name: string } | null;
}) {
  return {
    id: s.serviceCode,
    serviceCode: s.serviceCode,
    dbId: s.id,
    name: s.name,
    type: s.type,
    departmentId: s.department?.departmentCode || s.departmentCode || (s.departmentId ? String(s.departmentId) : ''),
    departmentName: s.department?.name || s.departmentName || 'Chưa xác định',
    price: s.price,
    hasBHYT: s.hasBHYT,
    duration: s.duration || '',
    status: s.status,
    desc: s.description || '',
  };
}

// Lấy danh sách toàn bộ dịch vụ từ bảng thật `services` (có ràng buộc @unique trên service_code)
export async function getServices() {
  try {
    const cookieStore = await cookies();
    if (cookieStore.get('user_role')?.value !== 'admin') {
      return { success: false, message: 'Không có quyền truy cập' };
    }

    let services = await prisma.service.findMany({
      include: { department: { select: { id: true, departmentCode: true, name: true } } },
      orderBy: { id: 'asc' },
    });

    if (services.length === 0) {
      for (const item of DEFAULT_SERVICES) {
        await prisma.service.upsert({
          where: { serviceCode: item.serviceCode },
          update: {},
          create: item,
        });
      }
      services = await prisma.service.findMany({
        include: { department: { select: { id: true, departmentCode: true, name: true } } },
        orderBy: { id: 'asc' },
      });
    }

    return { success: true, data: services.map(formatService) };
  } catch (error) {
    console.error("Lỗi lấy danh sách dịch vụ:", error);
    return { success: false, message: 'Lỗi máy chủ' };
  }
}

// Lưu 1 dịch vụ mới vào bảng `services` (tự sinh mã DV duy nhất nếu để trống, chặn trùng bằng @unique)
export async function saveService(data: any) {
  try {
    const cookieStore = await cookies();
    if (cookieStore.get('user_role')?.value !== 'admin') {
      return { success: false, message: 'Không có quyền truy cập' };
    }

    const manualCode = normalizeCodeInput(data.id);
    if (manualCode) {
      const existing = await prisma.service.findUnique({
        where: { serviceCode: manualCode },
        select: { id: true },
      });
      if (existing) {
        return { success: false, message: 'Mã dịch vụ đã tồn tại!' };
      }
    }

    // Lookup khoa trong DB thật
    let matchedDepartment: { id: number; departmentCode: string | null; name: string } | null = null;
    const rawDept = typeof data.departmentId === 'string' ? data.departmentId.trim() : '';
    if (rawDept) {
      const parsedId = Number.parseInt(rawDept, 10);
      matchedDepartment = await prisma.department.findFirst({
        where: Number.isNaN(parsedId)
          ? { departmentCode: rawDept }
          : { OR: [{ id: parsedId }, { departmentCode: rawDept }] },
        select: { id: true, departmentCode: true, name: true },
      });
    }

    const createPayload = (serviceCode: string) => ({
      serviceCode,
      name: String(data.name || '').trim(),
      type: String(data.type || 'Khám bệnh').trim(),
      departmentId: matchedDepartment?.id ?? null,
      departmentCode: matchedDepartment?.departmentCode ?? (rawDept || null),
      departmentName: matchedDepartment?.name ?? (data.departmentName || 'Chưa xác định'),
      price: Number(data.price) || 0,
      hasBHYT: Boolean(data.hasBHYT),
      duration: data.duration ? String(data.duration).trim() : null,
      status: String(data.status || 'Hoạt động'),
      description: data.desc ? String(data.desc).trim() : null,
    });

    const created = manualCode
      ? await prisma.service.create({ data: createPayload(manualCode) })
      : await withUniqueCodeRetry(
          (attempt) => generateUniqueServiceCode(prisma, attempt),
          async (code) => {
            await prisma.service.create({ data: createPayload(code) });
            return code;
          },
          'serviceCode'
        );

    const savedCode = typeof created === 'string' ? created : created.serviceCode;
    return { success: true, serviceCode: savedCode, message: `Lưu dịch vụ ${savedCode} thành công!` };
  } catch (error) {
    if (isUniqueConstraintError(error, 'serviceCode')) {
      return { success: false, message: 'Mã dịch vụ đã tồn tại!' };
    }
    console.error("Lỗi lưu dịch vụ:", error);
    return { success: false, message: 'Lỗi máy chủ' };
  }
}

// Lấy chi tiết 1 dịch vụ theo mã dịch vụ (serviceCode) hoặc id số
export async function getServiceDetail(id: string) {
  try {
    const cleanId = decodeURIComponent(id).trim();
    const numericId = Number.parseInt(cleanId, 10);
    const service = await prisma.service.findFirst({
      where: Number.isNaN(numericId)
        ? { serviceCode: cleanId }
        : { OR: [{ serviceCode: cleanId }, { id: numericId }] },
      include: { department: { select: { id: true, departmentCode: true, name: true } } },
    });

    if (!service) return { success: false, message: 'Không tìm thấy dịch vụ' };
    return { success: true, data: formatService(service) };
  } catch (error) {
    return { success: false, message: 'Lỗi máy chủ' };
  }
}

// Cập nhật trạng thái dịch vụ trong bảng `services`
export async function updateServiceStatus(id: string, newStatus: string) {
  try {
    const cookieStore = await cookies();
    if (cookieStore.get('user_role')?.value !== 'admin') {
      return { success: false, message: 'Không có quyền truy cập' };
    }

    const cleanId = decodeURIComponent(id).trim();
    const numericId = Number.parseInt(cleanId, 10);
    const service = await prisma.service.findFirst({
      where: Number.isNaN(numericId)
        ? { serviceCode: cleanId }
        : { OR: [{ serviceCode: cleanId }, { id: numericId }] },
      select: { id: true },
    });

    if (!service) return { success: false, message: 'Không tìm thấy dịch vụ' };

    await prisma.service.update({
      where: { id: service.id },
      data: { status: newStatus },
    });

    return { success: true, message: `Đã chuyển trạng thái sang: ${newStatus}` };
  } catch (error) {
    console.error("Lỗi cập nhật dịch vụ:", error);
    return { success: false, message: 'Lỗi máy chủ' };
  }
}
