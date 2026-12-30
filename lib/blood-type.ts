export const BLOOD_TYPE_OPTIONS = [
  'A+',
  'A-',
  'B+',
  'B-',
  'AB+',
  'AB-',
  'O+',
  'O-',
] as const;

export const DEFAULT_UNKNOWN_BLOOD_TYPE = 'Chưa xác định';

const UNKNOWN_BLOOD_TYPE_VALUES = new Set([
  '',
  'chưa xác định',
  'chưa cập nhật',
  'chưa rõ',
  '--',
  'n/a',
  'unknown',
]);

export function normalizeBloodTypeInput(value?: string | null): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || UNKNOWN_BLOOD_TYPE_VALUES.has(trimmed.toLowerCase())) {
    return '';
  }

  const compact = trimmed.replace(/\s+/g, '').toUpperCase();
  const standardMatch = BLOOD_TYPE_OPTIONS.find((option) => option === compact);
  if (standardMatch) return standardMatch;

  return trimmed;
}

export function resolveBloodTypeForStorage(value?: string | null): string {
  const normalized = normalizeBloodTypeInput(value);
  return normalized || DEFAULT_UNKNOWN_BLOOD_TYPE;
}

export function isKnownBloodType(value?: string | null): boolean {
  return normalizeBloodTypeInput(value).length > 0;
}

export function getRhFactorLabel(bloodType?: string | null): string {
  const normalized = normalizeBloodTypeInput(bloodType);
  if (!normalized) return 'Chưa xác định';
  if (normalized.endsWith('+')) return 'Dương tính';
  if (normalized.endsWith('-')) return 'Âm tính';
  return 'Chưa xác định';
}

export function getRhFactorShortLabel(bloodType?: string | null): string {
  const normalized = normalizeBloodTypeInput(bloodType);
  if (!normalized) return 'ABO / Rh';
  if (normalized.endsWith('+')) return 'Rh Dương (+)';
  if (normalized.endsWith('-')) return 'Rh Âm (-)';
  return 'ABO / Rh';
}
