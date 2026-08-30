import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySession } from '@/lib/auth';
import { DashboardClient } from './dashboard-client';

export const dynamic = 'force-dynamic';

export default async function Dashboard() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!(await verifySession(token))) {
    redirect('/login');
  }

  return <DashboardClient />;
}