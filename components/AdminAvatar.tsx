'use client';

import { useState } from 'react';

interface AdminAvatarProps {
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

export function normalizeAdminName(fullName?: string | null): string {
  return (fullName || '').normalize('NFC').trim();
}

export function getAdminInitials(fullName?: string | null): string {
  const cleaned = normalizeAdminName(fullName)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .trim();
  const name = cleaned || 'Admin';
  const words = name.split(/\s+/).filter(Boolean);

  if (words.length === 1) {
    return Array.from(words[0]).slice(0, 2).join('').toLocaleUpperCase('vi-VN');
  }

  const first = Array.from(words[0])[0];
  const last = words.at(-1)!;
  const number = last.match(/\d+$/)?.[0];
  const suffix = number ?? Array.from(last)[0];
  return `${first}${suffix}`.toLocaleUpperCase('vi-VN');
}

export default function AdminAvatar({
  fullName,
  avatar,
  size = 'sm',
  className = '',
}: AdminAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const displayName = normalizeAdminName(fullName) || 'Admin';
  const initials = getAdminInitials(displayName);
  const hasCustomImage = isCustomAvatarUrl(avatar) && failedSrc !== avatar;

  if (hasCustomImage) {
    return (
      <img
        src={avatar}
        alt={`Ảnh đại diện của ${displayName}`}
        onError={() => setFailedSrc(avatar)}
        className={`inline-block shrink-0 rounded-full border-2 border-white object-cover shadow-sm ring-1 ring-gray-200 ${sizes[size]} ${className}`}
      />
    );
  }

  return (
    <span
      role="img"
      aria-label={`Ảnh đại diện của ${displayName}`}
      className={`inline-flex shrink-0 items-center justify-center rounded-full border-2 border-white bg-[#2563EB] font-bold leading-none text-white shadow-sm ring-1 ring-blue-100 ${sizes[size]} ${className}`}
    >
      {initials}
    </span>
  );
}
