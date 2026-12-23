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

export interface ClinicPackageInfo {
  id: number;
  code: string;
  name: string;
  category: string;
  price: number;
  oldPrice: number | null;
  discount: string | null;
  targetGender: string | null;
  targetAge: string | null;
  description: string | null;
}

export interface ClinicKnowledgeSnapshot {
  facilities: ClinicFacilityInfo[];
  specialties: ClinicSpecialtyInfo[];
  doctors: ClinicDoctorInfo[];
  packages: ClinicPackageInfo[];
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
    doctors: [],
    packages: [],
    loadedFromDb: false,
    fetchedAt: Date.now(),
  };
}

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
    prisma.healthPackage.findMany({
      where: { status: 'Hoạt động' },
      select: {
        id: true,
        code: true,
        name: true,
        category: true,
        price: true,
        oldPrice: true,
        discount: true,
        targetGender: true,
        targetAge: true,
        description: true,
      },
      orderBy: { id: 'asc' },
      take: 25,
    }),
  ]);

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => reject(new Error('DB knowledge timeout')), DB_TIMEOUT_MS);
  });

  try {
    const [facilities, specialties, rawDoctors, packages] = await Promise.race([
      queryPromise,
      timeoutPromise,
    ]);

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

    return {
      facilities,
      specialties,
      doctors,
      packages,
      loadedFromDb: true,
      fetchedAt: Date.now(),
    };
  } catch (err) {
    console.warn('[AI Knowledge] Không thể nạp dữ liệu DB kịp thời, dùng ngữ cảnh chuẩn:', err instanceof Error ? err.message : err);
    return createEmptySnapshot();
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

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

export function formatClinicKnowledgeForPrompt(
  snapshot: ClinicKnowledgeSnapshot,
  userQuery: string
): string {
  const sections: string[] = [
    '=== DỮ LIỆU THỰC TẾ HỆ THỐNG Y TẾ MEDICARE (CHỈ ĐƯỢC DÙNG THÔNG TIN NÀY, KHÔNG TỰ BỊA) ===',
    '- Hotline đặt lịch & hỗ trợ 24/7: 0941.298.865 | Email: support@medicare.vn',
    '- Đường dẫn nội bộ hợp lệ trên web (dùng Markdown link khi gợi ý):',
    '  + Đặt lịch khám trực tuyến: [Đặt lịch khám ngay](/landing/dat-lich)',
    '  + Danh sách bác sĩ: [Xem danh sách bác sĩ](/landing/bac-si)',
    '  + Hệ thống bệnh viện: [Xem cơ sở bệnh viện](/landing/benh-vien)',
    '  + Danh sách phòng khám chuyên khoa: [Xem phòng khám](/landing/phong-kham)',
  ];

  if (snapshot.facilities.length > 0) {
    sections.push(
      'CƠ SỞ BỆNH VIỆN ĐANG HOẠT ĐỘNG:',
      ...snapshot.facilities.map((f) => `- ${f.name}: ${f.address}`)
    );
  } else {
    sections.push(
      'CƠ SỞ BỆNH VIỆN:',
      '- MediCare Hà Nội (Cầu Giấy, Hà Nội) và MediCare TP.HCM (Quận 5, TP.HCM).'
    );
  }

  if (snapshot.specialties.length > 0) {
    sections.push(
      `CHUYÊN KHOA HIỆN CÓ (${snapshot.specialties.length} chuyên khoa): ` +
        snapshot.specialties.map((s) => s.name).join(', ')
    );
  }

  const normalizedQuery = normalizeText(userQuery || '');
  const queryTokens = normalizedQuery
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  if (snapshot.doctors.length > 0) {
    // Ưu tiên đẩy các bác sĩ khớp từ khóa lên trước, giữ tối đa 20 bác sĩ trong prompt để gọn token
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
        return `- ${title} (${spec}, kinh nghiệm: ${doc.experience}, phí khám: ${formatVnd(doc.price)}${loc}) -> Hồ sơ: [/landing/bac-si/${doc.id}](/landing/bac-si/${doc.id})`;
      })
    );
  }

  if (snapshot.packages.length > 0) {
    const scoredPackages = snapshot.packages
      .map((pkg) => {
        const hay = normalizeText(`${pkg.code} ${pkg.name} ${pkg.category} ${pkg.description ?? ''}`);
        const score = queryTokens.reduce((acc, tk) => acc + (hay.includes(tk) ? 1 : 0), 0);
        return { pkg, score };
      })
      .sort((a, b) => b.score - a.score || a.pkg.id - b.pkg.id)
      .slice(0, 15);

    sections.push(
      'CÁC GÓI KHÁM SỨC KHỎE HIỆN HÀNH:',
      ...scoredPackages.map(({ pkg }) => {
        const discountInfo = pkg.discount ? ` (Ưu đãi ${pkg.discount})` : '';
        const target = [pkg.targetGender, pkg.targetAge].filter(Boolean).join(', ');
        return `- [${pkg.code}] ${pkg.name} (${pkg.category}): ${formatVnd(pkg.price)}${discountInfo}${target ? ` | Đối tượng: ${target}` : ''}`;
      })
    );
  }

  // Luôn đính kèm chính sách BHYT khi người dùng hỏi liên quan đến bảo hiểm / giá / thanh toán, hoặc tóm tắt ngắn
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
