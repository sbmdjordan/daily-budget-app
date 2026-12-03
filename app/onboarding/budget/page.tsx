import { redirect } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { categories, categoryGroups } from '@/lib/db/schema';
import { BudgetForm } from './_form';
import { StepIndicator } from '../_components/step-indicator';

export default async function OnboardingBudgetPage() {
  const userId = await requireUserId();

  const rows = await db
    .select({
      catId: categories.id,
      catName: categories.name,
      catSort: categories.sortOrder,
      groupName: categoryGroups.name,
      groupSort: categoryGroups.sortOrder,
    })
    .from(categories)
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .where(eq(categories.userId, userId))
    .orderBy(asc(categoryGroups.sortOrder), asc(categories.sortOrder));

  if (rows.length === 0) redirect('/onboarding/categories');

  const groups: { groupName: string; rows: { id: string; name: string }[] }[] = [];
  for (const r of rows) {
    const last = groups[groups.length - 1];
    if (last && last.groupName === r.groupName) {
      last.rows.push({ id: r.catId, name: r.catName });
    } else {
      groups.push({ groupName: r.groupName, rows: [{ id: r.catId, name: r.catName }] });
    }
  }

  return (
    <div className="space-y-6">
      <StepIndicator step={4} />
      <header className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Step 4 of 4 · Budget
        </p>
        <h1 className="text-[26px] font-semibold tracking-tight">
          Set your monthly budget.
        </h1>
        <p className="text-[14px] leading-relaxed text-muted-foreground">
          Roughly what you spend each month, per category. This becomes your
          default — same number every month, no monthly chore.
        </p>
      </header>

      <BudgetForm groups={groups} />
    </div>
  );
}
