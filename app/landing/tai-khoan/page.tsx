import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import prisma from '@/lib/prisma';
import { getDashboardPath } from '@/lib/auth-navigation';

export default async function TaiKhoanPage() {
  const cookieStore = await cookies();
  const userId = Number(cookieStore.get('user_id')?.value);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    redirect('/login?redirect=%2Fpatient%2Fdashboard');
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, status: true },
  });
  if (!user || user.status !== 'Hoạt động') {
    redirect('/login?redirect=%2Fpatient%2Fdashboard');
  }

  redirect(getDashboardPath(user.role));
}
