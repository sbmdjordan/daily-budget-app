import Link from 'next/link';
import { eq, and } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { categories } from '@/lib/db/schema';
import { getTransactions, groupByMonthAndDay, type TransactionRow } from '@/lib/transactions/queries';
import { formatDayLabel, formatGbp, formatMonthKey } from '@/lib/format';
import { TRANSACTION_FILTERS as FILTERS, transactionsHref } from '@/lib/transactions/filters';
import { getUserTimezone } from '@/lib/user/timezone';
import { todayYmd } from '@/lib/date';
import { cn } from '@/lib/utils';

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; category?: string }>;
}) {
  const userId = await requireUserId();
  const { filter, category: categoryId } = await searchParams;
  const active = FILTERS.find((f) => f.key === filter) ?? FILTERS[0];

  // Resolved first, and deliberately: an id that isn't one of this user's
  // categories resolves to null, and the list then falls back to unfiltered
  // rather than showing an empty page for a category that doesn't exist.
  const activeCategory = categoryId
    ? await db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)))
        .limit(1)
        .then((rows) => rows[0] ?? null)
    : null;

  const [rows, timeZone] = await Promise.all([
    getTransactions(userId, {
      types: active.types ? [...active.types] : undefined,
      needsReview: active.needsReview,
      categoryId: activeCategory?.id,
    }),
    getUserTimezone(userId),
  ]);

  const months = groupByMonthAndDay(rows);
  // Today where the user actually is, for the "Today"/"Yesterday" day headers.
  // This was hard-coded to Europe/London, so a transaction logged in Tokyo
  // before 9am filed itself under yesterday.
  const todayKey = todayYmd(timeZone);

  return (
    <div className="space-y-6">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          History
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Transactions</h1>
      </header>

      <nav className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={transactionsHref(f.key, activeCategory?.id)}
            className={cn(
              'rounded-full border px-3.5 py-1.5 text-xs font-medium transition',
              active.key === f.key
                ? 'border-ink bg-ink text-[color:var(--ink-foreground)]'
                : 'border-border bg-surface text-muted-foreground hover:text-foreground',
            )}
          >
            {f.label}
          </Link>
        ))}
      </nav>

      {activeCategory && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface/60 px-4 py-2.5">
          <span className="text-[13px] text-muted-foreground">
            Category: <span className="font-semibold text-foreground">{activeCategory.name}</span>
          </span>
          <Link
            href={transactionsHref(active.key, undefined)}
            className="text-[12px] font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Clear
          </Link>
        </div>
      )}

      {rows.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-border bg-surface p-6 text-center">
          <p className="text-sm text-muted-foreground">
            {activeCategory
              ? `No transactions in ${activeCategory.name} yet.`
              : active.key === 'review'
                ? 'Nothing to review right now.'
                : (
                  <>
                    No transactions yet. Tap the <span className="font-medium text-foreground">+</span> button to log one.
                  </>
                )}
          </p>
        </section>
      ) : (
        <div className="space-y-6">
          {months.map((month) => (
            <section key={month.monthKey} className="space-y-3">
              <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                {formatMonthKey(month.monthKey)}
              </h2>
              <div className="space-y-4">
                {month.days.map((day) => (
                  <div key={day.dayKey} className="space-y-1.5">
                    <h3 className="px-1 text-[12.5px] font-semibold text-foreground/80">
                      {formatDayLabel(day.dayKey, todayKey)}
                    </h3>
                    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
                      {day.rows.map((t) => (
                        <TransactionRowView
                          key={t.id}
                          row={t}
                          returnFilter={active.key}
                          returnCategory={activeCategory?.id}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function TransactionRowView({
  row,
  returnFilter,
  returnCategory,
}: {
  row: TransactionRow;
  returnFilter: string;
  returnCategory?: string;
}) {
  const signed =
    row.type === 'spend'
      ? -row.amountMinor
      : row.type === 'income'
        ? row.amountMinor
        : row.type === 'adjustment'
          ? row.amountMinor
          : 0;

  const primary =
    row.type === 'transfer'
      ? 'Transfer'
      : row.type === 'adjustment'
        ? 'Balance adjustment'
        : (row.categoryName ?? row.payee ?? (row.type === 'income' ? 'Income' : 'Spend'));

  const secondary =
    row.type === 'transfer'
      ? `${row.accountName} → ${row.transferAccountName ?? ''}`
      : row.coveredFromAccountId
        ? `${row.accountName} · covered from ${row.coveredFromAccountName ?? 'another account'}`
        : `${row.accountName}${row.payee ? ` · ${row.payee}` : ''}${
            row.payeeHint ? ` · ${row.payeeHint}` : ''
          }`;

  return (
    <li>
      <Link
        href={`/transactions/${row.id}?${new URLSearchParams({
          from: returnFilter,
          ...(returnCategory ? { fromCategory: returnCategory } : {}),
        })}`}
        className="flex items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-muted/40"
      >
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 truncate text-[14px] font-semibold">
            {primary}
            {row.needsReview && (
              <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-primary">
                Review
              </span>
            )}
            {row.coveredFromAccountId && (
              <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
                Covered
              </span>
            )}
          </p>
          <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">{secondary}</p>
        </div>
        <span
          className={cn(
            'font-mono text-[14px] font-semibold tabular-nums',
            row.type === 'transfer' && 'text-muted-foreground',
            signed < 0 && 'text-destructive',
            signed > 0 && 'text-good',
          )}
        >
          {row.type === 'transfer'
            ? formatGbp(row.amountMinor)
            : `${signed > 0 ? '+' : ''}${formatGbp(signed)}`}
        </span>
      </Link>
    </li>
  );
}

