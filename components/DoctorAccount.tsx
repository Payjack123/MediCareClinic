'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import DoctorAvatar, { normalizeDoctorName } from './DoctorAvatar';
import NotificationBell from './NotificationBell';

export type DoctorIdentity = {
  id: number;
  fullName: string;
  specialty: string | null;
  avatar: string | null;
};

let cachedDoctor: DoctorIdentity | null = null;
let inflightRequest: Promise<DoctorIdentity | null> | null = null;

async function fetchCurrentDoctor(): Promise<DoctorIdentity | null> {
  if (!inflightRequest) {
    inflightRequest = fetch('/api/auth/me', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return null;
        const result = await response.json();
        if (result.isLoggedIn && result.user) {
          const identity: DoctorIdentity = {
            id: result.user.id,
            fullName: typeof result.user.fullName === 'string' ? result.user.fullName : '',
            specialty: typeof result.user.specialty === 'string' ? result.user.specialty : null,
            avatar: typeof result.user.avatar === 'string' ? result.user.avatar : null,
          };
          cachedDoctor = identity;
          return identity;
        }
        cachedDoctor = null;
        return null;
      })
      .catch(() => cachedDoctor)
      .finally(() => {
        inflightRequest = null;
      });
  }
  return inflightRequest;
}

export function useCurrentDoctor(enabled = true): DoctorIdentity | null {
  const [doctor, setDoctor] = useState<DoctorIdentity | null>(cachedDoctor);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    fetchCurrentDoctor().then((identity) => {
      if (active) setDoctor(identity);
    });
    return () => {
      active = false;
    };
  }, [enabled]);

  return doctor;
}

interface DoctorAccountProps {
  fullName?: string | null;
  specialty?: string | null;
  avatar?: string | null;
  href?: string;
  showDivider?: boolean;
  showNotificationBell?: boolean;
}

export default function DoctorAccount({
  fullName,
  specialty,
  avatar,
  href = '/doctor/settings/profile',
  showDivider = true,
  showNotificationBell = true,
}: DoctorAccountProps) {
  const needsFetch = !fullName?.trim() || !specialty?.trim();
  const fetched = useCurrentDoctor(needsFetch);

  const rawName = normalizeDoctorName(fullName) || normalizeDoctorName(fetched?.fullName) || 'Bác sĩ';
  const resolvedSpecialty =
    (specialty && specialty !== 'Chưa cập nhật' ? specialty.trim() : '') ||
    (fetched?.specialty && fetched.specialty !== 'Chưa cập nhật' ? fetched.specialty.trim() : '') ||
    'Khoa Nội tổng quát';
  const resolvedAvatar =
    (avatar && !avatar.includes('ui-avatars.com') ? avatar : null) ??
    (fetched?.avatar && !fetched.avatar.includes('ui-avatars.com') ? fetched.avatar : null);

  return (
    <div className="flex shrink-0 items-center gap-4">
      {showNotificationBell && <NotificationBell />}
      <Link
        href={href}
        aria-label={`Hồ sơ cá nhân của BS. ${rawName}`}
        className={`flex shrink-0 items-center gap-3 rounded-xl py-1 transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 ${
          showDivider || showNotificationBell ? 'border-l border-gray-200 pl-4' : ''
        }`}
      >
        <div className="hidden text-right sm:block">
          <p className="max-w-44 truncate text-sm font-bold leading-tight text-gray-900">
            BS. {rawName}
          </p>
          <p className="max-w-44 truncate text-xs text-gray-500">{resolvedSpecialty}</p>
        </div>
        <DoctorAvatar fullName={rawName} avatar={resolvedAvatar} size="sm" />
      </Link>
    </div>
  );
}
