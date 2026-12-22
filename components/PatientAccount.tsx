'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import PatientAvatar from './PatientAvatar';

export default function PatientAccount({
  fullName,
  href = '/patient/profile',
}: {
  fullName?: string | null;
  href?: string;
}) {
  const [accountName, setAccountName] = useState('');

  useEffect(() => {
    if (fullName?.trim()) return;
    const controller = new AbortController();

    async function loadAccount() {
      try {
        const response = await fetch('/api/auth/me', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) return;
        const result = await response.json();
        if (!controller.signal.aborted && result.isLoggedIn && typeof result.user?.fullName === 'string') {
          setAccountName(result.user.fullName);
        }
      } catch {
        // The account remains available while a temporary connection issue resolves.
      }
    }

    loadAccount();
    return () => controller.abort();
  }, [fullName]);

  const name = fullName?.trim() || accountName || 'Bệnh nhân';

  return (
    <Link
      href={href}
      aria-label={href === '/landing' ? 'Về trang chủ MediCare' : `Thông tin cá nhân của ${name}`}
      className="ml-auto flex shrink-0 items-center gap-4 border-l border-gray-200 pl-6 focus-visible:rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600"
    >
      <span className="max-w-44 truncate text-sm font-bold text-gray-900">{name}</span>
      <PatientAvatar fullName={name} />
    </Link>
  );
}
