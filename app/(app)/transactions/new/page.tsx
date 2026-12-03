import Link from 'next/link';
import { redirect } from 'next/navigation';
import { and, asc, eq } from 'drizzle-orm';
import { ArrowLeft } from 'lucide-react';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { categories, categoryGroups, financialAccounts } from '@/lib/db/schema';
import { getUserTimezone } from '@/lib/user/timezone';
import { todayYmd } from '@/lib/date';
import { QuickAddForm } from './_form';

export default async function NewTransactionPage() {
  const userId = await requireUserId();

  const [accts, cats, timeZone] = await Promise.all([
    db
      .select({ id: financialAccounts.id, name: financialAccounts.name })
      .from(financialAccounts)
      .where(
        and(eq(financialAccounts.userId, userId), eq(financialAccounts.archived, false)),
      )
      .orderBy(asc(financialAccounts.sortOrder), asc(financialAccounts.name)),
    db
      .select({
        id: categories.id,
        name: categories.name,
        groupName: categoryGroups.name,
        groupSort: categoryGroups.sortOrder,
        catSort: categories.sortOrder,
        hideFromBudget: categories.hideFromBudget,
      })
      .from(categories)
      .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
      .where(and(eq(categories.userId, userId), eq(categories.archived, false)))
      .orderBy(asc(categoryGroups.sortOrder), asc(categories.sortOrder)),
    getUserTimezone(userId),
  ]);

  if (accts.length === 0) redirect('/onboarding/accounts');

  const spendCategories = cats
    .filter((c) => !c.hideFromBudget)
    .map((c) => ({ id: c.id, name: c.name, groupName: c.groupName }));
  const transferTags = cats
    .filter((c) => c.hideFromBudget)
    .map((c) => ({ id: c.id, name: c.name }));

  return (
    <div className="space-y-6">
      <Link
        href="/budget"
        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground transition hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" strokeWidth={2} /> Back
      </Link>

      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Quick add
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">
          Log a transaction
        </h1>
      </header>

      <QuickAddForm
        accounts={accts}
        categories={spendCategories}
        transferTags={transferTags}
        today={todayYmd(timeZone)}
      />
    </div>
  );
}
