import Link from 'next/link';
import { and, asc, eq } from 'drizzle-orm';
import { ArrowLeft } from 'lucide-react';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { categories, categoryGroups } from '@/lib/db/schema';
import { CategorySettingsForm } from './_form';

export default async function CategorySettingsPage() {
  const userId = await requireUserId();

  const rows = await db
    .select({
      id: categories.id,
      name: categories.name,
      amountMinor: categories.defaultAmountMinor,
      fundedFromPlay: categories.fundedFromPlay,
      groupName: categoryGroups.name,
      sortOrder: categories.sortOrder,
      groupSort: categoryGroups.sortOrder,
    })
    .from(categories)
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .where(
      and(eq(categories.userId, userId), eq(categories.hideFromBudget, false)),
    )
    .orderBy(asc(categoryGroups.sortOrder), asc(categories.sortOrder));

  const fixed = rows
    .filter((r) => r.groupName === 'Fixed')
    .map((r) => ({
      id: r.id,
      name: r.name,
      amountMinor: r.amountMinor,
      fundedFromPlay: r.fundedFromPlay,
    }));
  const variable = rows
    .filter((r) => r.groupName === 'Variable')
    .map((r) => ({
      id: r.id,
      name: r.name,
      amountMinor: r.amountMinor,
      fundedFromPlay: r.fundedFromPlay,
    }));

  return (
    <div className="space-y-6 pb-8">
      <Link
        href="/budget"
        className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="mr-1 size-4" /> Budget
      </Link>

      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Categories</h1>
        <p className="text-sm text-muted-foreground">
          Edit names + monthly defaults. Add, remove, reorder. Changes apply
          from this month onwards.
        </p>
      </header>

      <CategorySettingsForm initialFixed={fixed} initialVariable={variable} />
    </div>
  );
}
