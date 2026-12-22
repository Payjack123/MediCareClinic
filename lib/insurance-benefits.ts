interface InsuranceParticipantGroup {
  code: string;
  label: string;
  coveragePercent: 80 | 95 | 100;
  before2026?: 80 | 95;
}

// Article 22 of the Health Insurance Law and Resolution 261/2025/QH15.
// These are group entitlements within the insured scope, not invoice discounts.
export const INSURANCE_PARTICIPANT_GROUPS: readonly InsuranceParticipantGroup[] = [
  { code: 'CHILD_UNDER_6', label: 'Trẻ em dưới 6 tuổi', coveragePercent: 100 },
  { code: 'POOR_HOUSEHOLD', label: 'Người thuộc hộ nghèo', coveragePercent: 100 },
  { code: 'NEAR_POOR_HOUSEHOLD', label: 'Người thuộc hộ cận nghèo', coveragePercent: 100, before2026: 95 },
  { code: 'REVOLUTIONARY_MERIT', label: 'Người có công với cách mạng', coveragePercent: 100 },
  { code: 'VETERAN', label: 'Cựu chiến binh thuộc diện quy định', coveragePercent: 100 },
  { code: 'MILITARY_POLICE', label: 'Quân đội, công an thuộc diện quy định', coveragePercent: 100 },
  { code: 'MARTYR_RELATIVE', label: 'Thân nhân liệt sĩ thuộc diện quy định', coveragePercent: 100 },
  { code: 'SOCIAL_ASSISTANCE', label: 'Người hưởng trợ cấp xã hội hằng tháng thuộc diện quy định', coveragePercent: 100 },
  { code: 'ETHNIC_DIFFICULT_AREA', label: 'Người dân tộc thiểu số tại vùng khó khăn thuộc diện quy định', coveragePercent: 100 },
  { code: 'SOCIAL_PENSION_75', label: 'Người từ đủ 75 tuổi hưởng trợ cấp hưu trí xã hội', coveragePercent: 100, before2026: 80 },
  { code: 'PENSIONER', label: 'Người đang hưởng lương hưu', coveragePercent: 95 },
  { code: 'MONTHLY_INCAPACITY', label: 'Người hưởng trợ cấp mất sức lao động hằng tháng do BHXH đóng', coveragePercent: 95 },
  { code: 'MERIT_RELATIVE', label: 'Thân nhân người có công theo điểm k khoản 3 Điều 12', coveragePercent: 95 },
  { code: 'ETHNIC_TRANSITION', label: 'Người dân tộc thiểu số tại xã hết diện khó khăn thuộc diện hỗ trợ', coveragePercent: 95 },
  { code: 'STUDENT', label: 'Học sinh, sinh viên', coveragePercent: 80 },
  { code: 'EMPLOYEE', label: 'Người lao động tại doanh nghiệp', coveragePercent: 80 },
  { code: 'PUBLIC_EMPLOYEE', label: 'Cán bộ, công chức, viên chức', coveragePercent: 80 },
  { code: 'HOUSEHOLD', label: 'Người tham gia BHYT theo hộ gia đình', coveragePercent: 80 },
  { code: 'SELF_EMPLOYED', label: 'Lao động tự do tham gia BHYT', coveragePercent: 80 },
];

export const INSURANCE_BENEFIT_SOURCES = [
  {
    title: 'Điều 12 và Điều 22 Luật Bảo hiểm y tế',
    url: 'https://congbaocdn.chinhphu.vn/180507251028987904/2026/3/31/minh-gui-mergecong-bao-so-172-ngay-31-03-47087signed-1774926218786452481435.pdf#page=49',
  },
  {
    title: 'Quyền lợi mới từ 01/01/2026 theo Nghị quyết 261/2025/QH15',
    url: 'https://baohiemxahoi.gov.vn/tintuc/Pages/linh-vuc-bao-hiem-xa-hoi.aspx?CateID=0&ItemID=25997&OtItem=date',
  },
];

export function getInsuranceBenefit(groupCode: unknown, policyDate: string) {
  const group = INSURANCE_PARTICIPANT_GROUPS.find(item => item.code === groupCode);
  if (!group) return null;
  return {
    code: group.code,
    label: group.label,
    coveragePercent: policyDate < '2026-01-01' && group.before2026 ? group.before2026 : group.coveragePercent,
  };
}
