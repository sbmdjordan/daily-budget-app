import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { financialAccounts, users } from '@/lib/db/schema';
import { PaycheckSetupForm } from './_form';
import { StepIndicator } from '../_components/step-indicator';

export default async function OnboardingPaycheckSetupPage() {
  const userId = await requireUserId();
  const [accts, [user]] = await Promise.all([
    db
      .select({ id: financialAccounts.id })
      .from(financialAccounts)
      .where(eq(financialAccounts.userId, userId))
      .limit(1),
    db
      .select({
        hasCcDebt: users.hasCcDebt,
        debtPercent: users.debtPercent,
        selfEmployed: users.selfEmployed,
        taxPercent: users.taxPercent,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1),
  ]);
  if (accts.length === 0) redirect('/onboarding/accounts');
  if (!user) redirect('/sign-in');

  return (
    <div className="space-y-6">
      <StepIndicator step={2} />
      <header className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Step 2 of 4 · Paycheck
        </p>
        <h1 className="text-[26px] font-semibold tracking-tight">
          A couple of quick questions.
        </h1>
        <p className="text-[14px] leading-relaxed text-muted-foreground">
          These help the app give you a sensible paycheck split. Skip with
          &quot;No&quot; and you can revisit later in Settings.
        </p>
      </header>

      <PaycheckSetupForm initial={user} />
    </div>
  );
}
