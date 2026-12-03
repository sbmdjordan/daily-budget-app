import Link from 'next/link';
import { Wallet } from 'lucide-react';
import { and, asc, eq, isNotNull, ne } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { financialAccounts } from '@/lib/db/schema';
import { getBudgetSnapshot, getPaydayCandidates } from '@/lib/budget/queries';
import { countNeedsReview } from '@/lib/transactions/queries';
import { formatGbp, formatMonth, formatShortDate } from '@/lib/format';
import { getUserTimezone } from '@/lib/user/timezone';
import { todayInZone } from '@/lib/date';
import { cn } from '@/lib/utils';
import { BudgetCategories } from './_categories';
import { PlayTopUps } from './_play-topup';
import { PaydayCandidates } from './payday/_candidates';

export default async function BudgetPage() {
  const userId = await requireUserId();

  // This is the screen the app opens on, so nothing here waits on anything it
  // doesn't actually depend on. All five reads are independent — only the
  // top-up account list needs the snapshot first, for the main account to
  // exclude. The snapshot resolves the user's zone itself; the month label
  // below needs it too, which is why it's also fetched here rather than
  // forcing the snapshot to wait on it.
  const [snapshot, timeZone, needsReviewCount, paydayCandidates, driftedAccounts] =
    await Promise.all([
      getBudgetSnapshot(userId),
      getUserTimezone(userId),
      countNeedsReview(userId),
      // Pay-sized income already in the app that hasn't been claimed as this
      // cycle's pay. Surfaced off a real transaction rather than off
      // `paydayDue`, which only fires once the *estimated* payday has passed —
      // pay that arrives early would otherwise go unprompted for weeks.
      getPaydayCandidates(userId),
      // Accounts whose running tally has drifted from Monzo's live balance
      // (measured after each sync), so drift is caught the day it appears.
      db
        .select({
          id: financialAccounts.id,
          name: financialAccounts.name,
          driftMinor: financialAccounts.lastReconciledDriftMinor,
        })
        .from(financialAccounts)
        .where(
          and(
            eq(financialAccounts.userId, userId),
            eq(financialAccounts.archived, false),
            isNotNull(financialAccounts.lastReconciledDriftMinor),
            ne(financialAccounts.lastReconciledDriftMinor, 0),
          ),
        ),
    ]);

  // The month the user is actually in. Reading `new Date()` here labelled the
  // page "September" for the first nine hours of 1 October in Tokyo.
  const today = todayInZone(timeZone);

  const { play } = snapshot;

  // Candidate source accounts for a Play top-up — anything except the main
  // account itself (you can't move money from an account into itself).
  const topUpAccounts = play.hasPay
    ? await db
        .select({ id: financialAccounts.id, name: financialAccounts.name })
        .from(financialAccounts)
        .where(
          and(
            eq(financialAccounts.userId, userId),
            eq(financialAccounts.archived, false),
            play.mainAccountId ? ne(financialAccounts.id, play.mainAccountId) : undefined,
          ),
        )
        .orderBy(asc(financialAccounts.sortOrder), asc(financialAccounts.name))
    : [];

  const playOver = play.leftMinor < 0;
  const playSpentPct =
    play.totalMinor > 0
      ? Math.min(100, Math.round((play.spentMinor / play.totalMinor) * 100))
      : playOver
        ? 100
        : 0;

  const reservedCount = snapshot.groups.reduce((n, g) => n + g.rows.length, 0);
  const nothingToShow = snapshot.groups.length === 0 && play.rows.length === 0;

  return (
    <div className="space-y-6">
      {/* Eyebrow + H1 only — the floating settings cog in (app)/layout handles settings. */}
      <header className="pr-12">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {formatMonth(today)} ·{' '}
          <span className="text-foreground/70">
            {snapshot.daysRemaining}{' '}
            {snapshot.daysRemaining === 1 ? 'day' : 'days'} left
          </span>
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Budget</h1>
      </header>

      {needsReviewCount > 0 && (
        <Link
          href="/review/next"
          className="flex items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3 text-[13.5px] font-semibold text-primary transition hover:bg-primary/10"
        >
          <span>
            {needsReviewCount} synced {needsReviewCount === 1 ? 'transaction' : 'transactions'} to
            review
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}

      {driftedAccounts.length > 0 && (
        <Link
          href="/settings/monzo"
          className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-[13.5px] font-semibold text-amber-700 transition hover:bg-amber-500/10 dark:text-amber-500"
        >
          <span>
            {driftedAccounts.length === 1
              ? `${driftedAccounts[0]!.name} is ${formatGbp(
                  Math.abs(driftedAccounts[0]!.driftMinor ?? 0),
                  true,
                )} out from Monzo`
              : `${driftedAccounts.length} accounts don't match Monzo`}{' '}
            — check
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}

      {/* When the pay is already in the app, confirming the actual transaction
          beats re-typing the amount — and avoids a second income row for money
          that's already counted. The manual route stays one tap away. */}
      {paydayCandidates.length > 0 ? (
        <div className="space-y-2">
          <PaydayCandidates candidates={paydayCandidates} />
          <Link
            href="/budget/payday"
            className="block text-center text-[12.5px] font-medium text-muted-foreground transition hover:text-foreground"
          >
            None of these? Enter it manually
          </Link>
        </div>
      ) : (
        <Link
          href="/budget/payday"
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-surface/40 px-4 py-3 text-[13.5px] font-semibold text-foreground transition hover:border-primary/60 hover:bg-surface hover:text-primary"
        >
          <Wallet className="size-4" strokeWidth={1.75} />
          I&apos;ve been paid
        </Link>
      )}

      {/* Play Money hero — the headline number */}
      {play.hasPay ? (
        <section className="rounded-3xl bg-ink p-5 text-[color:var(--ink-foreground)] shadow-[0_18px_40px_-24px_rgba(0,16,38,0.45)]">
          <div className="flex items-baseline justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[color:var(--ink-foreground)]/55">
              {playOver ? 'Over your play money' : 'Play money left'}
            </p>
            {/* Prefixed "~" because the divisor is an estimated payday, not a
                known one — see PlaySummary.estimatedDaysRemaining. No daily
                average at all once payday is due: the pot has no days left to
                spread over, and £0.00/day would read as "spend nothing". */}
            {!playOver && play.estimatedDaysRemaining > 0 && (
              <p className="font-mono text-[12px] text-[color:var(--ink-foreground)]/65 tabular-nums">
                ~{formatGbp(play.dailyAvgMinor, true)}/day
              </p>
            )}
          </div>
          <p
            className={cn(
              'mt-1 font-mono text-[40px] font-semibold leading-none tracking-tight tabular-nums',
              playOver && 'text-[color:var(--destructive)]',
            )}
          >
            {formatGbp(Math.abs(play.leftMinor))}
          </p>

          <div className="mt-5">
            <div
              className="h-1 w-full overflow-hidden rounded-full"
              style={{ background: 'rgba(240,234,216,0.14)' }}
              aria-hidden
            >
              <div
                className="h-full rounded-full bg-[color:var(--ink-foreground)] transition-all"
                style={{ width: `${playSpentPct}%` }}
              />
            </div>
            <div className="mt-2.5 flex items-baseline justify-between text-[12px] text-[color:var(--ink-foreground)]/65">
              <span>
                <span className="font-mono text-[color:var(--ink-foreground)] tabular-nums">
                  {formatGbp(play.spentMinor)}
                </span>{' '}
                spent
              </span>
              <span className="font-mono tabular-nums">
                of {formatGbp(play.totalMinor)}
              </span>
            </div>
            {/* The pot runs payday-to-payday, while the categories below run on
                the calendar month — say so, rather than letting two different
                periods sit on one screen looking like one. */}
            {play.cycleStartYmd && (
              <p className="mt-2 text-[11px] text-[color:var(--ink-foreground)]/45">
                {/* "since <date>" is fact — it's the payday that was recorded.
                    The countdown is a guess (last payday + a month), so it says
                    "roughly". Pay dates can move, so the app genuinely
                    doesn't know; stating a bare day count would overclaim. */}
                since {formatShortDate(play.cycleStartYmd)}
                {play.estimatedDaysRemaining > 0 && (
                  <>
                    {' '}· roughly {play.estimatedDaysRemaining}{' '}
                    {play.estimatedDaysRemaining === 1 ? 'day' : 'days'} to payday
                  </>
                )}
              </p>
            )}
          </div>

          {play.paydayDue && (
            <Link
              href="/budget/payday"
              className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-[color:var(--ink-foreground)]/10 px-3 py-2 text-[11.5px] leading-relaxed text-[color:var(--ink-foreground)]/85 transition hover:bg-[color:var(--ink-foreground)]/15"
            >
              <span>
                It&apos;s been {play.daysSincePay} days since you logged pay. This
                pot stays as it is until you tell us you&apos;ve been paid.
              </span>
              <span aria-hidden>→</span>
            </Link>
          )}

          {play.stillNegative ? (
            <p className="mt-4 rounded-xl bg-[color:var(--destructive)]/15 px-3 py-2 text-[11.5px] leading-relaxed text-[color:var(--ink-foreground)]/85">
              Your pay doesn&apos;t cover the essentials this month, even with
              0% going to savings. Trim some reserved expenses below.
            </p>
          ) : play.trimmed ? (
            <p className="mt-4 rounded-xl bg-[color:var(--ink-foreground)]/10 px-3 py-2 text-[11.5px] leading-relaxed text-[color:var(--ink-foreground)]/80">
              Trimmed your Invest / Give / Self-invest to{' '}
              {play.trimmedToPercent}% each this month.
            </p>
          ) : null}
        </section>
      ) : null}

      {play.hasPay && (
        <PlayTopUps accounts={topUpAccounts} topUps={play.topUps} />
      )}

      {!play.hasPay && (
        <Link
          href="/budget/payday"
          className="block rounded-3xl bg-ink p-5 text-[color:var(--ink-foreground)] shadow-[0_18px_40px_-24px_rgba(0,16,38,0.45)] transition hover:opacity-95"
        >
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[color:var(--ink-foreground)]/55">
            Play money
          </p>
          <p className="mt-1.5 text-[15px] font-semibold leading-snug">
            Log your pay to see your play money →
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ink-foreground)]/65">
            Tap &quot;I&apos;ve been paid&quot;, and we&apos;ll work out what&apos;s
            yours to spend after savings and reserved expenses.
          </p>
        </Link>
      )}

      {/* Reserved-for-bills line */}
      {reservedCount > 0 && (
        <div className="flex items-baseline justify-between rounded-2xl border border-border bg-surface/60 px-4 py-3">
          <span className="text-[12.5px] font-medium text-muted-foreground">
            Reserved for {reservedCount}{' '}
            {reservedCount === 1 ? 'category' : 'categories'}
          </span>
          <span className="font-mono text-[13.5px] font-semibold tabular-nums">
            {formatGbp(snapshot.totalBudgetMinor)}
          </span>
        </div>
      )}

      {nothingToShow ? (
        <EmptyCategories />
      ) : (
        <>
          {snapshot.groups.length > 0 && (
            <BudgetCategories groups={snapshot.groups} />
          )}
          {play.rows.length > 0 && <FromPlayList rows={play.rows} />}
        </>
      )}
    </div>
  );
}

function FromPlayList({
  rows,
}: {
  rows: { id: string; name: string; spentMinor: number; coveredMinor: number }[];
}) {
  return (
    <section className="space-y-2.5">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Funded by Play money
        </h2>
        <p className="text-[11px] text-muted-foreground">no set budget</p>
      </div>
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
        {rows.map((row) => (
          <li key={row.id}>
            <Link
              href={`/transactions?category=${row.id}`}
              className="flex items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-muted/40"
            >
              <p className="truncate text-[14px] font-semibold">{row.name}</p>
              <p className="shrink-0 text-right font-mono text-[13px] text-muted-foreground tabular-nums">
                {formatGbp(row.spentMinor)} spent
                {row.coveredMinor > 0 && (
                  <span className="mt-0.5 block text-[11px] text-muted-foreground/70">
                    + {formatGbp(row.coveredMinor)} covered
                  </span>
                )}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function EmptyCategories() {
  return (
    <section className="rounded-2xl border border-dashed border-border bg-surface p-6 text-center">
      <p className="text-sm text-muted-foreground">
        No categories yet. Add some in{' '}
        <Link
          href="/settings/categories"
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Settings
        </Link>
        .
      </p>
    </section>
  );
}
