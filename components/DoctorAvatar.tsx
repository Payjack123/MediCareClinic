'use client';

import { useState } from 'react';

interface DoctorAvatarProps {
  fullName?: string | null;
  avatar?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const sizes = {
  xs: 'h-8 w-8 text-xs',
  sm: 'h-10 w-10 text-sm',
  md: 'h-11 w-11 text-base',
  lg: 'h-24 w-24 text-3xl',
  xl: 'h-32 w-32 text-4xl',
};

function isCustomAvatarUrl(url?: string | null): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.includes('ui-avatars.com')) return false;
  return true;
}

export function normalizeDoctorName(fullName?: string | null): string {
  return (fullName || '')
    .normalize('NFC')
    .trim()
    .replace(/^BS\.?\s*/i, '')
    .trim();
}

export function getDoctorInitials(fullName?: string | null): string {
  const name = normalizeDoctorName(fullName) || 'Bác sĩ';
  const words = name.split(/\s+/);
  const first = Array.from(words[0])[0];
  const last = words.at(-1)!;
  const number = words.length > 1 ? last.match(/\d+$/)?.[0] : undefined;
  const suffix = number ?? (words.length > 1 ? Array.from(last)[0] : '');
  return `${first}${suffix}`.toLocaleUpperCase('vi-VN');
}

export default function DoctorAvatar({
  fullName,
  avatar,
  size = 'sm',
  className = '',
}: DoctorAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const displayName = normalizeDoctorName(fullName) || 'Bác sĩ';
  const initials = getDoctorInitials(displayName);
  const hasCustomImage = isCustomAvatarUrl(avatar) && failedSrc !== avatar;

  if (hasCustomImage) {
    return (
      <img
        src={avatar}
        alt={`Ảnh đại diện của BS. ${displayName}`}
        onError={() => setFailedSrc(avatar)}
        className={`inline-block shrink-0 rounded-full border-2 border-white object-cover shadow-sm ring-1 ring-gray-200 ${sizes[size]} ${className}`}
      />
    );
  }

  return (
    <span
      role="img"
      aria-label={`Ảnh đại diện của BS. ${displayName}`}
      className={`inline-flex shrink-0 items-center justify-center rounded-full border-2 border-white bg-[#2563EB] font-bold leading-none text-white shadow-sm ring-1 ring-blue-100 ${sizes[size]} ${className}`}
    >
      {initials}
    </span>
  );
}
