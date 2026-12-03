'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { ChevronDown, Star } from 'lucide-react';
import type { BudgetGroup } from '@/lib/budget/queries';
import { setCategoryPinned } from '@/lib/budget/actions';
import { formatGbp } from '@/lib/format';
import { cn } from '@/lib/utils';

export function BudgetCategories({ groups }: { groups: BudgetGroup[] }) {
  const [showAll, setShowAll] = useState(false);
  const [pending, startTransition] = useTransition();

  const hiddenCount = groups.reduce(
    (n, g) => n + g.rows.filter((r) => !r.pinned).length,
    0,
  );

  function togglePin(id: string, next: boolean) {
    startTransition(async () => {
      await setCategoryPinned(id, next);
    });
  }

  // When collapsed, show only pinned rows (and only groups that still have one).
  const visibleGroups = groups
    .map((g) => ({
      ...g,
      rows: showAll ? g.rows : g.rows.filter((r) => r.pinned),
    }))
    .filter((g) => g.rows.length > 0);

  const nothingPinned = hiddenCount > 0 && visibleGroups.length === 0 && !showAll;

  return (
    <div className={cn('space-y-6', pending && 'opacity-70')}>
      {nothingPinned ? (
        <section className="rounded-2xl border border-dashed border-border bg-surface p-6 text-center">
          <p className="text-sm text-muted-foreground">
            Nothing pinned yet. Tap{' '}
            <span className="font-medium text-foreground">Show all</span> below,
            then star the categories you want on your home screen.
          </p>
        </section>
      ) : (
        visibleGroups.map((group) => {
          // Totals reflect what's actually shown so the header never disagrees
          // with the rows beneath it.
          const shownBudget = group.rows.reduce(
            (s, r) => s + r.monthlyBudgetMinor,
            0,
          );
          const shownSpent = group.rows.reduce((s, r) => s + r.spentMinor, 0);
          return (
            <section key={group.id} className="space-y-2.5">
              <div className="flex items-baseline justify-between px-1">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  {group.name}
                </h2>
                <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {formatGbp(shownSpent)} / {formatGbp(shownBudget)}
                </p>
              </div>
              <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
                {group.rows.map((row) => {
                  const overspent = row.remainingMinor < 0;
                  return (
                    <li
                      key={row.id}
                      className="flex items-center gap-2.5 px-4 py-3.5"
                    >
                      <button
                        type="button"
                        onClick={() => togglePin(row.id, !row.pinned)}
                        disabled={pending}
                        aria-pressed={row.pinned}
                        aria-label={
                          row.pinned
                            ? `Unpin ${row.name} from home`
                            : `Pin ${row.name} to home`
                        }
                        className={cn(
                          '-ml-1.5 flex size-8 shrink-0 items-center justify-center rounded-full transition disabled:opacity-50',
                          row.pinned
                            ? 'text-primary hover:bg-primary/10'
                            : 'text-muted-foreground/40 hover:bg-muted hover:text-muted-foreground',
                        )}
                      >
                        <Star
                          className="size-[18px]"
                          strokeWidth={1.75}
                          fill={row.pinned ? 'currentColor' : 'none'}
                        />
                      </button>
                      <Link
                        href={`/transactions?category=${row.id}`}
                        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg transition hover:opacity-70"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-semibold">
                            {row.name}
                          </p>
                          <p className="mt-0.5 font-mono text-[11.5px] text-muted-foreground tabular-nums">
                            spent {formatGbp(row.spentMinor)} of{' '}
                            {formatGbp(row.monthlyBudgetMinor)} ·{' '}
                            <span className={overspent ? 'text-destructive' : ''}>
                              {overspent
                                ? `${formatGbp(Math.abs(row.remainingMinor))} over`
                                : `${formatGbp(row.remainingMinor)} left`}
                            </span>
                          </p>
                          {row.coveredMinor > 0 && (
                            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground/70 tabular-nums">
                              + {formatGbp(row.coveredMinor)} covered from savings
                            </p>
                          )}
                        </div>
                        <div className="text-right">
                          <p
                            className={cn(
                              'font-mono text-[17px] font-semibold leading-none tabular-nums',
                              overspent && 'text-destructive',
                            )}
                          >
                            {formatGbp(row.dailyAvgMinor, true)}
                          </p>
                          <p className="mt-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                            / day
                          </p>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}

      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border bg-surface/40 px-4 py-3 text-[13px] font-semibold text-muted-foreground transition hover:border-primary/60 hover:bg-surface hover:text-primary"
        >
          <ChevronDown
            className={cn('size-4 transition-transform', showAll && 'rotate-180')}
            strokeWidth={2}
          />
          {showAll ? 'Show less' : `Show all (${hiddenCount} more)`}
        </button>
      )}
    </div>
  );
}
