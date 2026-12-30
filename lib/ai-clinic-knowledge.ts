/**
 * ============================================================================
 * TẦNG TRI THỨC PHÒNG KHÁM CHO AI (DATABASE-GROUNDED RAG)
 * ============================================================================
 * File này là nơi "dạy" (nạp kiến thức thực tế) cho Chatbot AI MediCare mà
 * KHÔNG cần fine-tune mô hình tốn kém. Có 5 cơ chế chính giúp AI khôn hơn:
 *  1. Chuẩn hóa tiếng Việt không dấu để tìm đúng dữ liệu bất kể cách gõ.
 *  2. Truy vấn dữ liệu thật từ 5 bảng DB (cơ sở, chuyên khoa, phòng khám, bác sĩ, dịch vụ) -> chống bịa (Anti-Hallucination).
 *  3. Cache 5 phút + gộp truy vấn trùng -> Admin sửa DB là AI tự cập nhật kiến thức mới.
 *  4. Nạp quy định BHYT chuẩn luật & chỉ bung chi tiết khi khách hỏi liên quan (tránh nhiễu prompt).
 *  5. Chấm điểm liên quan (Relevance Scoring) đẩy đúng bác sĩ/phòng khám khớp câu hỏi lên đầu + rào chắn cấm bịa dịch vụ/link sai.
 */
import prisma from '@/lib/prisma';
import { INSURANCE_PARTICIPANT_GROUPS } from '@/lib/insurance-benefits';

export interface ClinicFacilityInfo {
  id: number;
  name: string;
  address: string;
}

export interface ClinicSpecialtyInfo {
  id: number;
  name: string;
  description: string | null;
}

export interface ClinicRoomInfo {
  id: number;
  name: string;
  roomNumber: string | null;
  type: string;
  facilityName: string | null;
  specialtyName: string | null;
}

export interface ClinicDoctorInfo {
  id: number;
  fullName: string;
  degree: string | null;
  specialtyName: string | null;
  experience: string;
  price: number;
  rating: number;
  facilityNames: string[];
}

export interface ClinicServiceInfo {
  id: string;
  name: string;
  type: string;
  departmentName?: string;
  price: number;
  hasBHYT?: boolean;
  desc?: string;
}

export interface ClinicKnowledgeSnapshot {
  facilities: ClinicFacilityInfo[];
  specialties: ClinicSpecialtyInfo[];
  clinics: ClinicRoomInfo[];
  doctors: ClinicDoctorInfo[];
  services: ClinicServiceInfo[];
  loadedFromDb: boolean;
  fetchedAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 phút
const DB_TIMEOUT_MS = 3500;

let cachedSnapshot: ClinicKnowledgeSnapshot | null = null;
let inFlightPromise: Promise<ClinicKnowledgeSnapshot> | null = null;

function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(amount)}đ`;
}

// [CƠ CHẾ 1 - HIỂU NGÔN NGỮ TIẾNG VIỆT]
// Chuẩn hóa chữ thường + bỏ dấu tiếng Việt (VD: "Tim mạch" -> "tim mach")
// giúp bộ lọc phía dưới nhận diện chính xác dù bệnh nhân gõ có dấu hay không dấu.
function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function createEmptySnapshot(): ClinicKnowledgeSnapshot {
  return {
    facilities: [],
    specialties: [],
    clinics: [],
    doctors: [],
    services: [],
    loadedFromDb: false,
    fetchedAt: Date.now(),
  };
}

// ============================================================================
// [CƠ CHẾ 2 - NẠP TRI THỨC THẬT TỪ DATABASE (GROUNDING / CHỐNG ẢO GIÁC)]
// Đọc song song 5 bảng nghiệp vụ đang hoạt động (Facility, Specialty, Clinic,
// DoctorProfile, Service) để AI trả lời đúng địa chỉ, chuyên khoa, bác sĩ,
// phí khám và dịch vụ thật thay vì tự bịa thông tin.
// ============================================================================
async function fetchSnapshotFromDb(): Promise<ClinicKnowledgeSnapshot> {
  const queryPromise = Promise.all([
    prisma.facility.findMany({
      where: { status: 'Hoạt động' },
      select: { id: true, name: true, address: true },
      orderBy: { id: 'asc' },
      take: 10,
    }),
    prisma.specialty.findMany({
      select: { id: true, name: true, description: true },
      orderBy: { id: 'asc' },
      take: 40,
    }),
    prisma.clinic.findMany({
      where: { status: 'Hoạt động' },
      select: {
        id: true,
        name: true,
        roomNumber: true,
        type: true,
        facility: { select: { name: true } },
        specialty: { select: { name: true } },
      },
      orderBy: [{ facilityId: 'asc' }, { id: 'asc' }],
      take: 25,
    }),
    prisma.doctorProfile.findMany({
      where: { status: 'Đang làm việc' },
      select: {
        id: true,
        degree: true,
        experience: true,
        price: true,
        rating: true,
        user: { select: { fullName: true } },
        specialty: { select: { name: true } },
        clinics: {
          select: { facility: { select: { name: true } } },
          take: 2,
        },
      },
      orderBy: [{ rating: 'desc' }, { id: 'asc' }],
      take: 30,
    }),
    prisma.service.findMany({
      where: { status: 'Hoạt động' },
      select: {
        serviceCode: true,
        name: true,
        type: true,
        departmentName: true,
        price: true,
        hasBHYT: true,
        description: true,
      },
      orderBy: { id: 'asc' },
      take: 40,
    }),
  ]);

  // Giới hạn thời gian chờ DB tối đa 3.5 giây (Fail-open):
  // nếu DB mạng chậm, không để chatbot bị treo mà vẫn trả về ngữ cảnh chuẩn.
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => reject(new Error('DB knowledge timeout')), DB_TIMEOUT_MS);
  });

  try {
    const [facilities, specialties, rawClinics, rawDoctors, rawServices] = await Promise.race([
      queryPromise,
      timeoutPromise,
    ]);

    const clinics: ClinicRoomInfo[] = rawClinics.map((c) => ({
      id: c.id,
      name: c.name,
      roomNumber: c.roomNumber,
      type: c.type,
      facilityName: c.facility?.name ?? null,
      specialtyName: c.specialty?.name ?? null,
    }));

    const doctors: ClinicDoctorInfo[] = rawDoctors.map((doc) => {
      const facilitySet = new Set<string>();
      for (const clinic of doc.clinics) {
        if (clinic.facility?.name) facilitySet.add(clinic.facility.name);
      }
      return {
        id: doc.id,
        fullName: doc.user.fullName,
        degree: doc.degree,
        specialtyName: doc.specialty?.name ?? null,
        experience: doc.experience,
        price: doc.price,
        rating: doc.rating,
        facilityNames: Array.from(facilitySet),
      };
    });

    const services: ClinicServiceInfo[] = rawServices.map((item) => ({
      id: item.serviceCode,
      name: item.name,
      type: item.type || 'Dịch vụ',
      departmentName: item.departmentName || undefined,
      price: Number(item.price) || 0,
      hasBHYT: Boolean(item.hasBHYT),
      desc: item.description || undefined,
    }));

    return {
      facilities,
      specialties,
      clinics,
      doctors,
      services,
      loadedFromDb: true,
      fetchedAt: Date.now(),
    };
  } catch (err) {
    console.warn(
      '[AI Knowledge] Không thể nạp dữ liệu DB kịp thời, dùng ngữ cảnh chuẩn:',
      err instanceof Error ? err.message : err
    );
    return createEmptySnapshot();
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

// ============================================================================
// [CƠ CHẾ 3 - TỰ ĐỘNG "HỌC" DỮ LIỆU MỚI & TỐI ƯU TỐC ĐỘ (CACHE + DEDUPE)]
// - Lưu cache trong RAM 5 phút: hàng trăm lượt chat chỉ tốn 1 lần đọc DB.
// - Khi Admin thêm bác sĩ / đổi phí khám / thêm dịch vụ, tối đa 5 phút sau
//   AI tự biết dữ liệu mới mà không cần train lại hay sửa code.
// - Dùng inFlightPromise để nếu nhiều khách hỏi cùng lúc khi cache hết hạn
//   thì chỉ gửi 1 truy vấn duy nhất xuống DB.
// ============================================================================
export async function getClinicKnowledgeSnapshot(): Promise<ClinicKnowledgeSnapshot> {
  if (cachedSnapshot && Date.now() - cachedSnapshot.fetchedAt < CACHE_TTL_MS) {
    return cachedSnapshot;
  }

  if (!inFlightPromise) {
    inFlightPromise = fetchSnapshotFromDb()
      .then((snapshot) => {
        if (snapshot.loadedFromDb) {
          cachedSnapshot = snapshot;
        }
        return snapshot;
      })
      .finally(() => {
        inFlightPromise = null;
      });
  }

  return inFlightPromise;
}

// ============================================================================
// [CƠ CHẾ 4 - NẠP TRI THỨC NGHIỆP VỤ BHYT CHUẨN LUẬT]
// Tổng hợp đúng 3 mức hưởng (100% / 95% / 80%) từ dữ liệu pháp lý chuẩn của hệ thống
// (Điều 22 Luật BHYT & NQ 261/2025/QH15) để AI tư vấn chính xác về quyền lợi BHYT.
// ============================================================================
export function buildInsuranceSummary(): string {
  const full100 = INSURANCE_PARTICIPANT_GROUPS.filter((g) => g.coveragePercent === 100)
    .slice(0, 6)
    .map((g) => g.label)
    .join(', ');
  const rate95 = INSURANCE_PARTICIPANT_GROUPS.filter((g) => g.coveragePercent === 95)
    .map((g) => g.label)
    .join(', ');
  const rate80 = INSURANCE_PARTICIPANT_GROUPS.filter((g) => g.coveragePercent === 80)
    .map((g) => g.label)
    .join(', ');

  return [
    'CHÍNH SÁCH BHYT ĐANG ÁP DỤNG TẠI MEDICARE (theo Điều 22 Luật BHYT & Nghị quyết 261/2025/QH15 từ 01/01/2026):',
    `- Mức hưởng 100% trong phạm vi BHYT: ${full100}, người từ đủ 75 tuổi hưởng trợ cấp hưu trí xã hội...`,
    `- Mức hưởng 95%: ${rate95}.`,
    `- Mức hưởng 80%: ${rate80}.`,
    '- Lưu ý: Mức hưởng áp dụng trong phạm vi chi trả BHYT đúng tuyến/quy định hiện hành; mang theo CCCD gắn chip hoặc thẻ BHYT/VssID khi đến khám.',
  ].join('\n');
}

// ============================================================================
// [CƠ CHẾ 5 - ĐÓNG GÓI TRI THỨC, RÀO CHẮN & CHỌN LỌC THÔNG MINH THEO CÂU HỎI]
// Biến dữ liệu DB thành khối ngữ cảnh gắn vào System Prompt của Gemini trong route.ts.
// ============================================================================
export function formatClinicKnowledgeForPrompt(
  snapshot: ClinicKnowledgeSnapshot,
  userQuery: string
): string {
  // 5.1. RÀO CHẮN CHỐNG BỊA (GUARDRAILS) & WHITELIST ĐƯỜNG DẪN
  // Ép AI chỉ dùng dữ liệu thật, cấm gợi ý "gói khám" đã gỡ bỏ,
  // và chỉ được tạo link bấm tới các trang thực sự tồn tại trên website.
  const sections: string[] = [
    '=== DỮ LIỆU THỰC TẾ HỆ THỐNG Y TẾ MEDICARE (CHỈ ĐƯỢC DÙNG THÔNG TIN NÀY, KHÔNG TỰ BỊA) ===',
    '- QUAN TRỌNG VỀ MÔ HÌNH DỊCH VỤ: MediCare KHÔNG triển khai hay bán bất kỳ "gói khám sức khỏe" / "gói tầm soát" / "combo khám" nào. MediCare chỉ cung cấp khám chuyên khoa trực tiếp theo lượt với bác sĩ và các dịch vụ cận lâm sàng/xét nghiệm theo chỉ định. TUYỆT ĐỐI KHÔNG nhắc tên hay gợi ý bất kỳ gói khám nào.',
    '- Hotline đặt lịch & hỗ trợ 24/7: 0941.298.865 | Email: support@medicare.vn',
    '- Các trang chức năng thực tế trên website (chỉ dùng đúng các link nội bộ sau):',
    '  + Đặt lịch khám trực tuyến: [Đặt lịch khám ngay](/landing/dat-lich)',
    '  + Danh sách bác sĩ chuyên khoa: [Xem danh sách bác sĩ](/landing/bac-si)',
    '  + Hệ thống cơ sở bệnh viện: [Xem cơ sở bệnh viện](/landing/benh-vien)',
    '  + Hệ thống phòng khám chuyên khoa: [Xem phòng khám](/landing/phong-kham)',
    '  + Tin sức khỏe y khoa: [Đọc tin sức khỏe](/landing/bai-viet)',
  ];

  if (snapshot.facilities.length > 0) {
    sections.push(
      'CƠ SỞ BỆNH VIỆN ĐANG HOẠT ĐỘNG:',
      ...snapshot.facilities.map((f) => `- ${f.name}: ${f.address} -> [Xem cơ sở](/landing/benh-vien/${f.id})`)
    );
  } else {
    sections.push(
      'CƠ SỞ BỆNH VIỆN:',
      '- Hệ thống có 2 cơ sở chính tại Hà Nội và TP. Hồ Chí Minh (xem chi tiết tại [Xem cơ sở bệnh viện](/landing/benh-vien)).'
    );
  }

  if (snapshot.specialties.length > 0) {
    sections.push(
      `CHUYÊN KHOA HIỆN CÓ (${snapshot.specialties.length} chuyên khoa): ` +
        snapshot.specialties.map((s) => s.name).join(', ')
    );
  }

  // 5.2. TÁCH TỪ KHÓA TỪ CÂU HỎI NGƯỜI DÙNG
  // Dùng để chấm điểm liên quan (Relevance Scoring) bên dưới, giúp lọc đúng
  // phòng khám và bác sĩ khớp với triệu chứng/yêu cầu khách đang hỏi.
  const normalizedQuery = normalizeText(userQuery || '');
  const queryTokens = normalizedQuery
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  if (snapshot.clinics.length > 0) {
    // 5.3. CHẤM ĐIỂM LIÊN QUAN CHO PHÒNG KHÁM (RELEVANCE SCORING - TOP 12)
    // Đẩy các phòng khám khớp chuyên khoa/cơ sở người dùng hỏi lên đầu prompt
    // để AI gợi ý trúng phòng & tiết kiệm token đầu vào.
    const scoredClinics = snapshot.clinics
      .map((c) => {
        const hay = normalizeText(`${c.name} ${c.type} ${c.specialtyName ?? ''} ${c.facilityName ?? ''}`);
        const score = queryTokens.reduce((acc, tk) => acc + (hay.includes(tk) ? 1 : 0), 0);
        return { c, score };
      })
      .sort((a, b) => b.score - a.score || a.c.id - b.c.id)
      .slice(0, 12);

    sections.push(
      'PHÒNG KHÁM CHUYÊN KHOA ĐANG HOẠT ĐỘNG:',
      ...scoredClinics.map(({ c }) => {
        const room = c.roomNumber ? ` (Phòng ${c.roomNumber})` : '';
        const spec = c.specialtyName ? ` - Khoa ${c.specialtyName}` : '';
        const fac = c.facilityName ? ` | ${c.facilityName}` : '';
        return `- ${c.name}${room}${spec}${fac} -> [Xem phòng khám](/landing/phong-kham/${c.id})`;
      })
    );
  }

  if (snapshot.doctors.length > 0) {
    // 5.4. CHẤM ĐIỂM LIÊN QUAN CHO BÁC SĨ (RELEVANCE SCORING - TOP 20)
    // Ưu tiên các bác sĩ khớp từ khóa (tên, học vị, chuyên khoa, cơ sở);
    // nếu bằng điểm thì ưu tiên bác sĩ có rating cao hơn, kèm link hồ sơ thật /landing/bac-si/{id}.
    const scoredDoctors = snapshot.doctors
      .map((doc) => {
        const hay = normalizeText(
          `${doc.fullName} ${doc.degree ?? ''} ${doc.specialtyName ?? ''} ${doc.facilityNames.join(' ')}`
        );
        const score = queryTokens.reduce((acc, tk) => acc + (hay.includes(tk) ? 1 : 0), 0);
        return { doc, score };
      })
      .sort((a, b) => b.score - a.score || b.doc.rating - a.doc.rating)
      .slice(0, 20);

    sections.push(
      'ĐỘI NGŨ BÁC SĨ TIÊU BIỂU ĐANG LÀM VIỆC:',
      ...scoredDoctors.map(({ doc }) => {
        const title = doc.degree ? `${doc.degree} ${doc.fullName}` : doc.fullName;
        const spec = doc.specialtyName ? `Khoa ${doc.specialtyName}` : 'Đa khoa';
        const loc = doc.facilityNames.length > 0 ? ` | Cơ sở: ${doc.facilityNames.join(', ')}` : '';
        return `- ${title} (${spec}, kinh nghiệm: ${doc.experience}, phí khám: ${formatVnd(doc.price)}${loc}) -> [Xem hồ sơ](/landing/bac-si/${doc.id})`;
      })
    );
  }

  if (snapshot.services.length > 0) {
    // 5.5. NẠP DANH MỤC DỊCH VỤ KHÁM & CẬN LÂM SÀNG THẬT (TỐI ĐA 12 DỊCH VỤ)
    sections.push(
      'DỊCH VỤ KHÁM & CẬN LÂM SÀNG HIỆN CÓ:',
      ...snapshot.services.slice(0, 12).map((s) => {
        const bhytTag = s.hasBHYT ? ', hỗ trợ BHYT' : '';
        const dept = s.departmentName ? `, ${s.departmentName}` : '';
        return `- ${s.name} (${s.type}${dept}): ${formatVnd(s.price)}${bhytTag}`;
      })
    );
  }

  // 5.6. NẠP NGỮ CẢNH BHYT CÓ ĐIỀU KIỆN (CONDITIONAL CONTEXT INJECTION)
  // Chỉ bung bảng quy định BHYT chi tiết khi câu hỏi có liên quan đến bảo hiểm/chi phí;
  // câu hỏi bình thường chỉ đính kèm 1 dòng tóm tắt để prompt gọn, AI tập trung đúng trọng tâm.
  const asksInsurance = /bhyt|bao hiem|mien phi|thanh toan|chi phi|gia kham|vien phi/.test(normalizedQuery);
  if (asksInsurance) {
    sections.push(buildInsuranceSummary());
  } else {
    sections.push(
      'BẢO HIỂM Y TẾ (BHYT): MediCare hỗ trợ tiếp nhận BHYT đúng quy định (mức hưởng 80%, 95% hoặc 100% tùy nhóm đối tượng theo Luật BHYT & Nghị quyết 261/2025/QH15).'
    );
  }

  return sections.join('\n');
}
