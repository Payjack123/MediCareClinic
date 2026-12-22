import { redirect } from 'next/navigation';
import { getInsuranceData } from './actions';
import InsuranceClient from './InsuranceClient';

export const dynamic = 'force-dynamic';

export default async function InsurancePage() {
  const result = await getInsuranceData();
  if (!result.success && result.code === 'AUTH_REQUIRED') redirect('/login');
  if (!result.success && result.code === 'FORBIDDEN') redirect('/landing');
  return <InsuranceClient initialResult={result} />;
}
