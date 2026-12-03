import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { categories, financialAccounts } from '@/lib/db/schema';
import { CATEGORY_TEMPLATE } from '@/lib/onboarding/template';
import { CategoriesForm } from './_form';
import { StepIndicator } from '../_components/step-indicator';

export default async function OnboardingCategoriesPage() {
  const userId = await requireUserId();
  const [accts, cats] = await Promise.all([
    db
      .select({ id: financialAccounts.id })
      .from(financialAccounts)
      .where(eq(financialAccounts.userId, userId))
      .limit(1),
    db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.userId, userId))
      .limit(1),
  ]);
  if (accts.length === 0) redirect('/onboarding/accounts');
  if (cats.length > 0) redirect('/onboarding/budget-intro');

  const fixed =
    CATEGORY_TEMPLATE.find((g) => g.group === 'Fixed')?.categories.slice() ?? [];
  const variable =
    CATEGORY_TEMPLATE.find((g) => g.group === 'Variable')?.categories.slice() ?? [];

  return (
    <div className="space-y-6">
      <StepIndicator step={3} />
      <header className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Step 3 of 4 · Categories
        </p>
        <h1 className="text-[26px] font-semibold tracking-tight">
          Pick your categories.
        </h1>
        <p className="text-[14px] leading-relaxed text-muted-foreground">
          Start with our suggestions. Rename, remove, or add your own — match
          how you actually spend.
        </p>
      </header>

      <CategoriesForm initialFixed={[...fixed]} initialVariable={[...variable]} />
    </div>
  );
}
