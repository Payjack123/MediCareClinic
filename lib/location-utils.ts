export type ClinicRegionKey = 'HN' | 'HCM';

const EMPTY_LABELS = new Set([
  'chưa cập nhật',
  'chưa cập nhật chuyên khoa',
  'chưa có chuyên khoa',
  'chưa phân chuyên khoa',
  'n/a',
]);

export function normalizeVietnameseText(text?: string | null): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NORTH_KEYWORDS = [
  'ha noi',
  'hanoi',
  'hn',
  'ha long',
  'halong',
  'quang ninh',
  'hai phong',
  'hai duong',
  'bac ninh',
  'bac giang',
  'hung yen',
  'vinh phuc',
  'thai nguyen',
  'nam dinh',
  'ninh binh',
  'thai binh',
  'ha nam',
  'phu tho',
  'lang son',
  'lao cai',
  'yen bai',
  'tuyen quang',
  'hoa binh',
  'son la',
  'dien bien',
  'lai chau',
  'cao bang',
  'bac kan',
  'ha giang',
  'thanh hoa',
  'nghe an',
  'ha tinh',
  'quang binh',
  'quang tri',
  'thua thien hue',
  'hue',
  'mien bac',
  'bac bo',
  'cau giay',
  'dong da',
  'ba dinh',
  'hoan kiem',
  'hai ba trung',
  'thanh xuan',
  'hoang mai',
  'long bien',
  'tay ho',
  'nam tu liem',
  'bac tu liem',
  'ha dong',
];

const SOUTH_KEYWORDS = [
  'ho chi minh',
  'tphcm',
  'tp hcm',
  'hcm',
  'sai gon',
  'saigon',
  'sg',
  'binh duong',
  'dong nai',
  'bien hoa',
  'ba ria',
  'vung tau',
  'long an',
  'tay ninh',
  'binh phuoc',
  'can tho',
  'tien giang',
  'ben tre',
  'vinh long',
  'tra vinh',
  'dong thap',
  'an giang',
  'kien giang',
  'phu quoc',
  'soc trang',
  'bac lieu',
  'ca mau',
  'hau giang',
  'lam dong',
  'da lat',
  'khanh hoa',
  'nha trang',
  'binh thuan',
  'phan thiet',
  'ninh thuan',
  'dak lak',
  'buon ma thuot',
  'dak nong',
  'gia lai',
  'kon tum',
  'phu yen',
  'binh dinh',
  'quy nhon',
  'quang ngai',
  'quang nam',
  'da nang',
  'mien nam',
  'mien tay',
  'nam bo',
  'thu duc',
  'binh thanh',
  'go vap',
  'phu nhuan',
  'tan binh',
  'tan phu',
  'binh tan',
  'ben nghe',
];

function containsKeyword(normalizedText: string, keyword: string): boolean {
  if (!normalizedText) return false;
  return ` ${normalizedText} `.includes(` ${keyword} `);
}

export function getLocationKey(text?: string | null): ClinicRegionKey | null {
  const normalized = normalizeVietnameseText(text);
  if (!normalized) return null;

  if (SOUTH_KEYWORDS.some((kw) => containsKeyword(normalized, kw))) {
    return 'HCM';
  }
  if (NORTH_KEYWORDS.some((kw) => containsKeyword(normalized, kw))) {
    return 'HN';
  }
  return null;
}

export function hasRealSpecialtyName(value?: string | null): boolean {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  return !EMPTY_LABELS.has(trimmed.toLowerCase());
}

export interface DoctorFilterTarget {
  specialtyId?: number | null;
  specialty?: string | null;
  departmentId?: number | null;
  department?: string | null;
  address?: string | null;
}

export interface ClinicFilterItem {
  id: number;
  name: string;
  roomNumber?: string | null;
  status?: string | null;
  facilityId?: number | null;
  specialtyId?: number | null;
  departmentId?: number | null;
  specialty?: { id?: number; name: string } | null;
  department?: { id?: number; name: string } | null;
  facility?: { id?: number; name: string; address?: string | null; status?: string | null } | null;
}

export interface FilterClinicsResult<T extends ClinicFilterItem> {
  hasSpecialty: boolean;
  doctorRegion: ClinicRegionKey | null;
  clinics: T[];
}

export function filterClinicsForDoctor<T extends ClinicFilterItem>(
  clinics: T[],
  doctor: DoctorFilterTarget | null | undefined,
  options?: {
    facilityId?: number | null;
    preserveClinicId?: number | null;
  }
): FilterClinicsResult<T> {
  if (!doctor) {
    return { hasSpecialty: false, doctorRegion: null, clinics: [] };
  }

  const doctorSpecialtyName = hasRealSpecialtyName(doctor.specialty) ? doctor.specialty!.trim() : null;
  const doctorDepartmentName = hasRealSpecialtyName(doctor.department) ? doctor.department!.trim() : null;
  const hasSpecialty = Boolean(
    doctor.specialtyId || doctorSpecialtyName || doctor.departmentId || doctorDepartmentName
  );
  const doctorRegion = getLocationKey(doctor.address);

  if (!hasSpecialty) {
    return { hasSpecialty: false, doctorRegion, clinics: [] };
  }

  const normalizedDocSpecialty = normalizeVietnameseText(doctorSpecialtyName);
  const normalizedDocDepartment = normalizeVietnameseText(doctorDepartmentName);

  const filtered = clinics.filter((c) => {
    const isPreserved = Boolean(options?.preserveClinicId && c.id === options.preserveClinicId);

    // Chỉ giữ phòng khám/cơ sở đang hoạt động (trừ phòng đã lưu sẵn trước đó)
    if (!isPreserved) {
      if (c.status && c.status !== 'Hoạt động') return false;
      if (c.facility?.status && c.facility.status !== 'Hoạt động') return false;
    }

    // Bước 1: Lọc theo chuyên khoa / khoa
    const clinicSpecId = c.specialtyId ?? c.specialty?.id ?? null;
    const clinicSpecName = c.specialty?.name ? normalizeVietnameseText(c.specialty.name) : '';
    const clinicDeptId = c.departmentId ?? c.department?.id ?? null;
    const clinicDeptName = c.department?.name ? normalizeVietnameseText(c.department.name) : '';

    let matchSpecialty = false;
    if (clinicSpecId || clinicSpecName) {
      matchSpecialty = Boolean(
        (doctor.specialtyId && clinicSpecId && doctor.specialtyId === clinicSpecId) ||
          (normalizedDocSpecialty && clinicSpecName && normalizedDocSpecialty === clinicSpecName) ||
          (normalizedDocDepartment && clinicSpecName && normalizedDocDepartment === clinicSpecName)
      );
    } else if (clinicDeptId || clinicDeptName) {
      matchSpecialty = Boolean(
        (doctor.departmentId && clinicDeptId && doctor.departmentId === clinicDeptId) ||
          (normalizedDocDepartment && clinicDeptName && normalizedDocDepartment === clinicDeptName) ||
          (normalizedDocSpecialty && clinicDeptName && normalizedDocSpecialty === clinicDeptName)
      );
    } else {
      // Phòng khám chung chưa gắn chuyên khoa/khoa cụ thể
      matchSpecialty = true;
    }

    if (!matchSpecialty) return false;

    // Bước 2: Lọc theo cơ sở (nếu admin chọn lọc cơ sở thủ công khi bác sĩ chưa có địa chỉ rõ)
    const clinicFacilityId = c.facilityId ?? c.facility?.id ?? null;
    if (options?.facilityId && clinicFacilityId !== options.facilityId) {
      return false;
    }

    // Bước 3: Lọc theo khu vực địa lý (Miền Bắc -> Hà Nội, Miền Nam -> Sài Gòn)
    if (doctorRegion) {
      const clinicRegion = getLocationKey(
        `${c.facility?.name || ''} ${c.facility?.address || ''}`
      );
      if (clinicRegion && clinicRegion !== doctorRegion) {
        return false;
      }
    }

    return true;
  });

  return {
    hasSpecialty: true,
    doctorRegion,
    clinics: filtered,
  };
}
