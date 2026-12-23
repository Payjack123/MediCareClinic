'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import ReceptionistAvatar, { normalizeReceptionistName } from './ReceptionistAvatar';

export type ReceptionistIdentity = {
  id: number;
  fullName: string;
  avatar: string | null;
};

let cachedReceptionist: ReceptionistIdentity | null = null;
let inflightRequest: Promise<ReceptionistIdentity | null> | null = null;
const listeners = new Set<(identity: ReceptionistIdentity | null) => void>();

function notifyListeners(identity: ReceptionistIdentity | null) {
  listeners.forEach((listener) => listener(identity));
}

export function updateCurrentReceptionist(patch: Partial<ReceptionistIdentity>) {
  const next: ReceptionistIdentity = {
    id: patch.id ?? cachedReceptionist?.id ?? 0,
    fullName:
      patch.fullName !== undefined
        ? patch.fullName
        : (cachedReceptionist?.fullName ?? ''),
    avatar:
      patch.avatar !== undefined
        ? patch.avatar
        : (cachedReceptionist?.avatar ?? null),
  };
  cachedReceptionist = next;
  notifyListeners(next);
}

async function fetchCurrentReceptionist(): Promise<ReceptionistIdentity | null> {
  if (!inflightRequest) {
    inflightRequest = fetch('/api/auth/me', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return null;
        const result = await response.json();
        if (result.isLoggedIn && result.user) {
          const identity: ReceptionistIdentity = {
            id: result.user.id,
            fullName: typeof result.user.fullName === 'string' ? result.user.fullName : '',
            avatar: typeof result.user.avatar === 'string' ? result.user.avatar : null,
          };
          cachedReceptionist = identity;
          notifyListeners(identity);
          return identity;
        }
        cachedReceptionist = null;
        notifyListeners(null);
        return null;
      })
      .catch(() => cachedReceptionist)
      .finally(() => {
        inflightRequest = null;
      });
  }
  return inflightRequest;
}

export function useCurrentReceptionist(enabled = true): ReceptionistIdentity | null {
  const [receptionist, setReceptionist] = useState<ReceptionistIdentity | null>(cachedReceptionist);

  useEffect(() => {
    const listener = (identity: ReceptionistIdentity | null) => {
      setReceptionist(identity);
    };
    listeners.add(listener);

    if (enabled) {
      fetchCurrentReceptionist();
    }

    return () => {
      listeners.delete(listener);
    };
  }, [enabled]);

  return receptionist;
}

interface ReceptionistAccountProps {
  fullName?: string | null;
  avatar?: string | null;
  roleLabel?: string;
  href?: string;
  showDivider?: boolean;
}

export default function ReceptionistAccount({
  fullName,
  avatar,
  roleLabel = 'Lễ tân',
  href = '/receptionist/settings',
  showDivider = true,
}: ReceptionistAccountProps) {
  const fetched = useCurrentReceptionist(true);

  const rawName =
    normalizeReceptionistName(fullName) ||
    normalizeReceptionistName(fetched?.fullName) ||
    'Lễ tân';
  const resolvedAvatar =
    (avatar && !avatar.includes('ui-avatars.com') ? avatar : null) ??
    (fetched?.avatar && !fetched.avatar.includes('ui-avatars.com') ? fetched.avatar : null);

  return (
    <Link
      href={href}
      aria-label={`Hồ sơ cá nhân của Lễ tân ${rawName}`}
      className={`flex shrink-0 items-center gap-3 rounded-xl py-1 transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 ${
        showDivider ? 'border-l border-slate-200 pl-4' : ''
      }`}
    >
      <ReceptionistAvatar fullName={rawName} avatar={resolvedAvatar} size="sm" />
      <div className="hidden flex-col sm:flex">
        <span className="max-w-44 truncate text-sm font-semibold leading-tight text-slate-800">
          {rawName}
        </span>
        <span className="text-xs font-medium text-blue-600">{roleLabel}</span>
      </div>
    </Link>
  );
}
