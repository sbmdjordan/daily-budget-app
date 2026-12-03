import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { financialAccounts } from '@/lib/db/schema';
import { FirstAccountForm } from './_form';
import { StepIndicator } from '../_components/step-indicator';

export default async function OnboardingAccountsPage() {
  const userId = await requireUserId();
  const existing = await db
    .select({ id: financialAccounts.id })
    .from(financialAccounts)
    .where(eq(financialAccounts.userId, userId))
    .limit(1);
  if (existing.length > 0) redirect('/onboarding/paycheck-setup');

  return (
    <div className="space-y-7">
      <StepIndicator step={1} />
      <header className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Step 1 of 4 · Account
        </p>
        <h1 className="text-[26px] font-semibold tracking-tight">
          Add your first account.
        </h1>
        <p className="text-[14px] leading-relaxed text-muted-foreground">
          Start with the one you spend from most. You can add more later.
        </p>
      </header>

      <FirstAccountForm />
    </div>
  );
}
