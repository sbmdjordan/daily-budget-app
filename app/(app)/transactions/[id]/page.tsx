import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, asc, eq, or } from 'drizzle-orm';
import { ArrowLeft } from 'lucide-react';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { categories, categoryGroups, financialAccounts } from '@/lib/db/schema';
import { formatGbp } from '@/lib/format';
import { getTransactionById } from '@/lib/transactions/queries';
import { transactionsHref } from '@/lib/transactions/filters';
import { getUserTimezone } from '@/lib/user/timezone';
import { todayYmd } from '@/lib/date';
import { cn } from '@/lib/utils';
import { QuickAddForm } from '../new/_form';
import { DeleteTransactionForm } from './_delete-form';

const TYPE_LABEL: Record<string, string> = {
  spend: 'Spend',
  income: 'Income',
  transfer: 'Transfer',
  adjustment: 'Balance adjustment',
};

export default async function TransactionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /** Which filtered list this was opened from, so saving returns there. */
  searchParams: Promise<{ from?: string; fromCategory?: string }>;
}) {
  const { id } = await params;
  const { from, fromCategory } = await searchParams;
  const backHref = transactionsHref(from, fromCategory);
  const userId = await requireUserId();
  const row = await getTransactionById(userId, id);
  if (!row) return notFound();

  // Adjustments stay read-only (delete to redo via the account page).
  if (row.type === 'adjustment') {
    return (
      <AdjustmentDetail
        row={row}
        backHref={backHref}
        returnFilter={from}
        returnCategory={fromCategory}
      />
    );
  }

  const [accts, cats, timeZone] = await Promise.all([
    db
      .select({ id: financialAccounts.id, name: financialAccounts.name })
      .from(financialAccounts)
      .where(
        and(
          eq(financialAccounts.userId, userId),
          or(
            eq(financialAccounts.archived, false),
            eq(financialAccounts.id, row.accountId),
            row.transferAccountId
              ? eq(financialAccounts.id, row.transferAccountId)
              : undefined,
            row.coveredFromAccountId
              ? eq(financialAccounts.id, row.coveredFromAccountId)
              : undefined,
          ),
        ),
      )
      .orderBy(asc(financialAccounts.sortOrder), asc(financialAccounts.name)),
    db
      .select({
        id: categories.id,
        name: categories.name,
        groupName: categoryGroups.name,
        hideFromBudget: categories.hideFromBudget,
      })
      .from(categories)
      .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
      .where(and(eq(categories.userId, userId), eq(categories.archived, false)))
      .orderBy(asc(categoryGroups.sortOrder), asc(categories.sortOrder)),
    getUserTimezone(userId),
  ]);

  const spendCategories = cats
    .filter((c) => !c.hideFromBudget)
    .map((c) => ({ id: c.id, name: c.name, groupName: c.groupName }));
  const transferTags = cats
    .filter((c) => c.hideFromBudget)
    .map((c) => ({ id: c.id, name: c.name }));

  return (
    <div className="space-y-6">
      <Link
        href={backHref}
        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground transition hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" strokeWidth={2} /> Transactions
      </Link>

      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Edit
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">
          Edit transaction
        </h1>
      </header>

      <QuickAddForm
        accounts={accts}
        categories={spendCategories}
        transferTags={transferTags}
        today={todayYmd(timeZone)}
        initial={{
          id: row.id,
          type: row.type as 'spend' | 'income' | 'transfer',
          amountMinor: row.amountMinor,
          accountId: row.accountId,
          transferAccountId: row.transferAccountId,
          categoryId: row.categoryId,
          date: row.date,
          payee: row.payee,
          note: row.note,
          coveredFromAccountId: row.coveredFromAccountId,
        }}
        returnFilter={from}
        returnCategory={fromCategory}
      />

      <div className="border-t border-border pt-5">
        <DeleteTransactionForm
          id={row.id}
          returnFilter={from}
          returnCategory={fromCategory}
        />
      </div>
    </div>
  );
}

function AdjustmentDetail({
  row,
  backHref,
  returnFilter,
  returnCategory,
}: {
  row: Awaited<ReturnType<typeof getTransactionById>>;
  backHref: string;
  returnFilter?: string;
  returnCategory?: string;
}) {
  if (!row) return null;
  return (
    <div className="space-y-6">
      <Link
        href={backHref}
        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground transition hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" strokeWidth={2} /> Transactions
      </Link>

      <header className="rounded-3xl bg-ink p-5 text-[color:var(--ink-foreground)] shadow-[0_18px_40px_-24px_rgba(0,16,38,0.45)]">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[color:var(--ink-foreground)]/55">
          {TYPE_LABEL[row.type] ?? row.type}
        </p>
        <p
          className={cn(
            'mt-1 font-mono text-[38px] font-semibold leading-none tracking-tight tabular-nums',
            row.amountMinor < 0 ? 'text-destructive' : 'text-[color:var(--good)]',
          )}
        >
          {formatGbp(row.amountMinor)}
        </p>
      </header>

      <dl className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
        <Field label="Date" value={row.date} />
        <Field label="Account" value={row.accountName} />
        {row.note ? <Field label="Note" value={row.note} /> : null}
      </dl>

      <p className="text-[12px] leading-relaxed text-muted-foreground">
        Balance adjustments aren&apos;t editable here. To change one, delete it
        and use the &quot;Adjust balance&quot; form on the account page.
      </p>

      <DeleteTransactionForm
        id={row.id}
        returnFilter={returnFilter}
        returnCategory={returnCategory}
      />
    </div>
  );
}

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-4 py-3">
      <dt className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </dt>
      <dd className="font-mono text-[14px] tabular-nums">{value}</dd>
    </div>
  );
}
