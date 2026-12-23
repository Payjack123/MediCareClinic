export function getDashboardPath(role?: string | null): string {
  switch (role?.toUpperCase()) {
    case 'DOCTOR':
      return '/doctor/dashboard';
    case 'ADMIN':
      return '/admin/dashboard';
    case 'RECEPTIONIST':
      return '/receptionist/dashboard';
    default:
      return '/patient/dashboard';
  }
}

export function getPostLoginPath(role?: string | null, redirectTo?: string | null): string {
  const dashboardPath = getDashboardPath(role);
  if (dashboardPath !== '/patient/dashboard') return dashboardPath;
  if (redirectTo === '/landing/dat-lich') return '/landing/dat-lich';
  if (redirectTo === '/patient/dashboard') return '/patient/dashboard';
  return '/landing';
}
