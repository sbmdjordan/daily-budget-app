import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { and, asc, eq } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { financialAccounts } from '@/lib/db/schema';
import {
  getPaydayCandidates,
  getPaydaySplit,
} from '@/lib/budget/queries';
import { bucketAmountOf, type AdjustableBucket } from '@/lib/budget/payday';
import { PAYDAY_BUCKETS } from '@/lib/budget/buckets';
import { formatGbp, formatShortDate } from '@/lib/format';
import { AmountForm } from './_form';
import { clearLastPayday } from './actions';
import { PaydayCandidates } from './_candidates';
import { ReimbursementCard } from './_reimbursement';
import { PaydaySplitView, type SplitRow } from './_split';

type PageProps = {
  searchParams: Promise<{ new?: string }>;
};

function formatRelative(then: Date, now: Date): string {
  const diffMs = now.getTime() - then.getTime();
  const diffMin = Math.round(diffMs / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ${diffHr === 1 ? 'hr' : 'hrs'} ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 30) return `${diffDay} ${diffDay === 1 ? 'day' : 'days'} ago`;
  return then.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export default async function PaydayPage({ searchParams }: PageProps) {
  const userId = await requireUserId();
  const { new: forceNew } = await searchParams;

  const [split, accounts, candidates] = await Promise.all([
    getPaydaySplit(userId),
    db
      .select({ id: financialAccounts.id, name: financialAccounts.name })
      .from(financialAccounts)
      .where(
        and(eq(financialAccounts.userId, userId), eq(financialAccounts.archived, false)),
      )
      .orderBy(asc(financialAccounts.sortOrder), asc(financialAccounts.name)),
    getPaydayCandidates(userId),
  ]);

  const showForm = !split.hasPay || forceNew === '1';

  return (
    <div className="space-y-6">
      <Link
        href="/budget"
        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground transition hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" strokeWidth={2} /> Budget
      </Link>

      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Payday
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">
          I&apos;ve been paid
        </h1>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
          {showForm
            ? candidates.length > 0
              ? 'Confirm the pay that landed, or enter it by hand below.'
              : 'Enter what landed and where, then mark each split off as you transfer it.'
            : 'Mark each split "Transferred" as you move the money. Tap a pencil to change an amount.'}
        </p>
      </header>

      {showForm ? (
        <div className="space-y-6">
          {/* Confirming an existing row is the primary path — it can't double-count
              money the bank sync already recorded. The form below stays for pay
              that landed in an unsynced account. */}
          <PaydayCandidates candidates={candidates} />
          {candidates.length > 0 && (
            <div className="flex items-center gap-3">
              <span className="h-px flex-1 bg-border" />
              <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                or enter it by hand
              </span>
              <span className="h-px flex-1 bg-border" />
            </div>
          )}
          <AmountForm
            accounts={accounts}
            defaultAccountId={split.mainAccountId}
            defaultAmount={
              split.hasPay ? (split.payMinor / 100).toFixed(2) : undefined
            }
            replaceCurrent={split.hasPay && forceNew === '1'}
          />
        </div>
      ) : (
        <PaydaySplitResult split={split} accounts={accounts} />
      )}
    </div>
  );
}

function PaydaySplitResult({
  split,
  accounts,
}: {
  split: Awaited<ReturnType<typeof getPaydaySplit>>;
  accounts: { id: string; name: string }[];
}) {
  const today = new Date();
  const { resolved, paydayState, base } = split;

  const rows: SplitRow[] = PAYDAY_BUCKETS.filter((b) =>
    b.requires === 'debt'
      ? split.hasCcDebt
      : b.requires === 'tax'
        ? split.selfEmployed
        : b.requires === 'reimbursement'
          ? split.reimbursementMinor > 0
          : b.requires === 'set_aside'
            ? split.setAsideMinor > 0
            : true,
  ).map((b) => ({
    key: b.key,
    label: b.label,
    sub: b.sub,
    adjustable: b.adjustable,
    amountMinor:
      b.key === 'play'
        ? resolved.playMinor
        : b.key === 'reimbursement'
          ? split.reimbursementMinor
          : b.key === 'set_aside'
            ? split.setAsideMinor
            : bucketAmountOf(resolved, b.key as AdjustableBucket),
    overridden:
      b.key !== 'play' &&
      b.key !== 'reimbursement' &&
      b.key !== 'set_aside' &&
      paydayState?.overrides?.[b.key as AdjustableBucket] != null,
    transferred: paydayState?.transfers?.[b.key] != null,
    accountId: split.bucketAccounts[b.key] ?? null,
  }));

  const playOver = resolved.playMinor < 0;
  const relative = split.paidAt ? formatRelative(split.paidAt, today) : '';

  return (
    <div className="space-y-6">
      {/* Paycheck hero */}
      <section className="rounded-3xl bg-ink p-5 text-[color:var(--ink-foreground)] shadow-[0_18px_40px_-24px_rgba(0,16,38,0.45)]">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[color:var(--ink-foreground)]/55">
          Paycheck{relative ? ` · ${relative}` : ''}
        </p>
        <p className="mt-1 font-mono text-[40px] font-semibold leading-none tracking-tight tabular-nums">
          {formatGbp(split.payMinor)}
        </p>
        {/* Name the transaction this cycle is anchored to. The pot's start date
            and its size both come from that row, so if either looks wrong this
            is the thing to check — same reasoning as the "Covered" badge. */}
        {split.incomeTxn && (
          <p className="mt-2 text-[11px] text-[color:var(--ink-foreground)]/45">
            {split.incomeTxn.adopted ? 'From' : 'Recorded in'}{' '}
            {split.incomeTxn.accountName} on {formatShortDate(split.incomeTxn.date)}
            {split.incomeTxn.payee ? ` · ${split.incomeTxn.payee}` : ''}
            {split.incomeTxn.source === 'monzo' ? ' · synced from Monzo' : ''}
          </p>
        )}
      </section>

      <ReimbursementCard
        reimbursementMinor={split.reimbursementMinor}
        payMinor={split.payMinor}
        splitBaseMinor={split.splitBaseMinor}
      />

      <PaydaySplitView
        rows={rows}
        reservedMinor={split.reservedMinor}
        accounts={accounts}
      />

      {base.adjustment ? (
        <TrimNote
          stillNegative={base.adjustment.stillNegative}
          shortfallMinor={Math.abs(resolved.playMinor)}
          toPercent={base.adjustment.effectiveInvestPercent}
        />
      ) : playOver ? (
        <aside className="rounded-2xl border border-dashed border-destructive/40 bg-destructive/5 p-4">
          <p className="text-[13px] font-semibold text-destructive">
            You&apos;re {formatGbp(Math.abs(resolved.playMinor))} over
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
            Lower one of the buckets above to bring Play money back to zero or
            more.
          </p>
        </aside>
      ) : null}

      <div className="flex gap-3">
        <Link
          href="/budget/payday?new=1"
          className="flex-1 rounded-xl border border-border bg-surface px-4 py-2.5 text-center text-[13.5px] font-semibold transition hover:bg-muted/60"
        >
          New amount
        </Link>
        <form action={clearLastPayday} className="flex-1">
          <button
            type="submit"
            className="w-full rounded-xl border border-transparent px-4 py-2.5 text-[13.5px] font-medium text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
          >
            Clear
          </button>
        </form>
      </div>
    </div>
  );
}

function TrimNote({
  stillNegative,
  shortfallMinor,
  toPercent,
}: {
  stillNegative: boolean;
  shortfallMinor: number;
  toPercent: number;
}) {
  return (
    <aside className="space-y-3 rounded-2xl border border-dashed border-primary/40 bg-muted/60 p-4">
      {stillNegative ? (
        <>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Heads up
            </p>
            <p className="mt-1 text-[14px] font-semibold">
              This paycheck doesn&apos;t cover your essentials
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
              Even with 0% to Investing, Giving and Self-investment, you&apos;re{' '}
              <span className="font-mono tabular-nums">
                {formatGbp(shortfallMinor)}
              </span>{' '}
              short. Worth a look at your reserved expenses.
            </p>
          </div>
          <Link
            href="/budget"
            className="inline-flex w-full items-center justify-center rounded-xl border border-border bg-surface px-4 py-2.5 text-[13.5px] font-semibold transition hover:bg-muted"
          >
            Review expenses →
          </Link>
        </>
      ) : (
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Auto-adjusted
          </p>
          <p className="mt-1 text-[14px] font-semibold">
            Trimmed your savings to {toPercent}% each this month
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
            Full 10% would have left Play money short, so Investing, Giving
            and Self-investment were each reduced to {toPercent}% to keep you
            above zero. Your saved defaults are unchanged.
          </p>
        </div>
      )}
    </aside>
  );
}
