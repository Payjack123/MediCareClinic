'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import AdminAvatar, { normalizeAdminName } from './AdminAvatar';
import NotificationBell from './NotificationBell';

export type AdminIdentity = {
  id: number;
  fullName: string;
  avatar: string | null;
};

let cachedAdmin: AdminIdentity | null = null;
let inflightRequest: Promise<AdminIdentity | null> | null = null;
const listeners = new Set<(identity: AdminIdentity | null) => void>();

function notifyListeners(identity: AdminIdentity | null) {
  listeners.forEach((listener) => listener(identity));
}

export function updateCurrentAdmin(patch: Partial<AdminIdentity>) {
  const next: AdminIdentity = {
    id: patch.id ?? cachedAdmin?.id ?? 0,
    fullName:
      patch.fullName !== undefined
        ? patch.fullName
        : (cachedAdmin?.fullName ?? ''),
    avatar:
      patch.avatar !== undefined
        ? patch.avatar
        : (cachedAdmin?.avatar ?? null),
  };
  cachedAdmin = next;
  notifyListeners(next);
}

async function fetchCurrentAdmin(): Promise<AdminIdentity | null> {
  if (!inflightRequest) {
    inflightRequest = fetch('/api/auth/me', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return cachedAdmin;
        const result = await response.json();
        if (result.isLoggedIn && result.user) {
          const identity: AdminIdentity = {
            id: result.user.id,
            fullName: typeof result.user.fullName === 'string' ? result.user.fullName : '',
            avatar: typeof result.user.avatar === 'string' ? result.user.avatar : null,
          };
          cachedAdmin = identity;
          notifyListeners(identity);
          return identity;
        }
        cachedAdmin = null;
        notifyListeners(null);
        return null;
      })
      .catch(() => cachedAdmin)
      .finally(() => {
        inflightRequest = null;
      });
  }
  return inflightRequest;
}

export function useCurrentAdmin(enabled = true): AdminIdentity | null {
  const [admin, setAdmin] = useState<AdminIdentity | null>(cachedAdmin);

  useEffect(() => {
    const listener = (identity: AdminIdentity | null) => {
      setAdmin(identity);
    };
    listeners.add(listener);

    if (enabled) {
      fetchCurrentAdmin();
    }

    return () => {
      listeners.delete(listener);
    };
  }, [enabled]);

  return admin;
}

interface AdminAccountProps {
  fullName?: string | null;
  avatar?: string | null;
  roleLabel?: string;
  href?: string;
  showDivider?: boolean;
  showNotificationBell?: boolean;
}

export default function AdminAccount({
  fullName,
  avatar,
  roleLabel = 'Quản trị viên',
  href = '/admin/settings',
  showDivider = true,
  showNotificationBell = true,
}: AdminAccountProps) {
  const needsFetch = !fullName?.trim() || avatar === undefined;
  const fetched = useCurrentAdmin(needsFetch);

  const rawName =
    normalizeAdminName(fullName) ||
    normalizeAdminName(fetched?.fullName) ||
    'Admin';
  const resolvedAvatar =
    (avatar && !avatar.includes('ui-avatars.com') ? avatar : null) ??
    (fetched?.avatar && !fetched.avatar.includes('ui-avatars.com') ? fetched.avatar : null);

  return (
    <div className="flex shrink-0 items-center gap-4">
      {showNotificationBell && <NotificationBell />}
      <Link
        href={href}
        aria-label={`Tài khoản quản trị của ${rawName}`}
        className={`flex shrink-0 items-center gap-3 rounded-xl py-1 transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 ${
          showDivider || showNotificationBell ? 'border-l border-slate-200 pl-4' : ''
        }`}
      >
        <div className="hidden text-right sm:block">
          <p className="max-w-52 truncate text-sm font-bold leading-tight text-slate-900">
            {rawName}
          </p>
          <p className="max-w-52 truncate text-xs text-slate-500">{roleLabel}</p>
        </div>
        <AdminAvatar fullName={rawName} avatar={resolvedAvatar} size="sm" />
      </Link>
    </div>
  );
}
