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

const EMPTY_SPECIALTY_LABELS = new Set([
  'chưa cập nhật',
  'chưa cập nhật chuyên khoa',
  'chưa có chuyên khoa',
  'chưa phân chuyên khoa',
  'n/a',
]);

export function normalizeDoctorSpecialty(value?: string | null): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) return null;
  if (EMPTY_SPECIALTY_LABELS.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

let cachedDoctor: DoctorIdentity | null = null;
let hasLoadedDoctor = false;
let inflightRequest: Promise<DoctorIdentity | null> | null = null;
const listeners = new Set<(identity: DoctorIdentity | null, loaded: boolean) => void>();

function notifyListeners(identity: DoctorIdentity | null, loaded: boolean) {
  listeners.forEach((listener) => listener(identity, loaded));
}

export function updateCurrentDoctor(patch: Partial<DoctorIdentity>) {
  const next: DoctorIdentity = {
    id: patch.id ?? cachedDoctor?.id ?? 0,
    fullName:
      patch.fullName !== undefined
        ? patch.fullName
        : (cachedDoctor?.fullName ?? ''),
    specialty:
      patch.specialty !== undefined
        ? normalizeDoctorSpecialty(patch.specialty)
        : (cachedDoctor?.specialty ?? null),
    avatar:
      patch.avatar !== undefined
        ? patch.avatar
        : (cachedDoctor?.avatar ?? null),
  };
  cachedDoctor = next;
  hasLoadedDoctor = true;
  notifyListeners(next, true);
}

async function fetchCurrentDoctor(): Promise<DoctorIdentity | null> {
  if (!inflightRequest) {
    inflightRequest = fetch('/api/auth/me', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) {
          hasLoadedDoctor = true;
          notifyListeners(cachedDoctor, true);
          return cachedDoctor;
        }
        const result = await response.json();
        if (result.isLoggedIn && result.user) {
          const identity: DoctorIdentity = {
            id: result.user.id,
            fullName: typeof result.user.fullName === 'string' ? result.user.fullName : '',
            specialty: normalizeDoctorSpecialty(result.user.specialty),
            avatar: typeof result.user.avatar === 'string' ? result.user.avatar : null,
          };
          cachedDoctor = identity;
          hasLoadedDoctor = true;
          notifyListeners(identity, true);
          return identity;
        }
        cachedDoctor = null;
        hasLoadedDoctor = true;
        notifyListeners(null, true);
        return null;
      })
      .catch(() => {
        hasLoadedDoctor = true;
        notifyListeners(cachedDoctor, true);
        return cachedDoctor;
      })
      .finally(() => {
        inflightRequest = null;
      });
  }
  return inflightRequest;
}

function useCurrentDoctorState(enabled = true): { doctor: DoctorIdentity | null; loaded: boolean } {
  const [state, setState] = useState<{ doctor: DoctorIdentity | null; loaded: boolean }>({
    doctor: cachedDoctor,
    loaded: hasLoadedDoctor,
  });

  useEffect(() => {
    const listener = (identity: DoctorIdentity | null, loaded: boolean) => {
      setState({ doctor: identity, loaded });
    };
    listeners.add(listener);

    if (enabled) {
      fetchCurrentDoctor();
    }

    return () => {
      listeners.delete(listener);
    };
  }, [enabled]);

  return state;
}

export function useCurrentDoctor(enabled = true): DoctorIdentity | null {
  return useCurrentDoctorState(enabled).doctor;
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
  const hasSpecialtyProp = specialty !== undefined;
  const needsFetch = !fullName?.trim() || !hasSpecialtyProp;
  const { doctor: fetched, loaded } = useCurrentDoctorState(needsFetch);

  const rawName = normalizeDoctorName(fullName) || normalizeDoctorName(fetched?.fullName) || 'Bác sĩ';
  const resolvedSpecialty = hasSpecialtyProp
    ? normalizeDoctorSpecialty(specialty)
    : normalizeDoctorSpecialty(fetched?.specialty);
  const specialtyReady = hasSpecialtyProp || loaded;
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
          <p className="max-w-52 truncate text-sm font-bold leading-tight text-gray-900">
            BS. {rawName}
          </p>
          {resolvedSpecialty ? (
            <p className="max-w-52 truncate text-xs text-gray-500">{resolvedSpecialty}</p>
          ) : specialtyReady ? (
            <p className="max-w-52 truncate text-xs text-gray-400">Chưa cập nhật chuyên khoa</p>
          ) : null}
        </div>
        <DoctorAvatar fullName={rawName} avatar={resolvedAvatar} size="sm" />
      </Link>
    </div>
  );
}
