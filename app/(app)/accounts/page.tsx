import Link from 'next/link';
import { and, asc, eq } from 'drizzle-orm';
import { Plus } from 'lucide-react';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { financialAccounts } from '@/lib/db/schema';
import { formatGbp } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ReorderableAccountList } from './_reorder-list';

export default async function AccountsPage() {
  const userId = await requireUserId();

  const accts = await db
    .select({
      id: financialAccounts.id,
      name: financialAccounts.name,
      type: financialAccounts.type,
      balanceMinor: financialAccounts.balanceMinor,
      excludeFromNetWorth: financialAccounts.excludeFromNetWorth,
    })
    .from(financialAccounts)
    .where(
      and(eq(financialAccounts.userId, userId), eq(financialAccounts.archived, false)),
    )
    .orderBy(asc(financialAccounts.sortOrder), asc(financialAccounts.name));

  const excludedAccounts = accts.filter((a) => a.excludeFromNetWorth);
  const excludedCount = excludedAccounts.length;
  const includedCount = accts.length - excludedCount;
  const allExcludedAreInvestment =
    excludedCount > 0 && excludedAccounts.every((a) => a.type === 'investment');
  const totalMinor = accts
    .filter((a) => !a.excludeFromNetWorth)
    .reduce((sum, a) => sum + a.balanceMinor, 0);

  return (
    <div className="space-y-6">
      <header className="pr-12">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Overview
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Accounts</h1>
      </header>

      {/* Net worth hero — navy */}
      <section className="rounded-3xl bg-ink p-5 text-[color:var(--ink-foreground)] shadow-[0_18px_40px_-24px_rgba(0,16,38,0.45)]">
        {/*
          The qualifier is fixed text, by request. It is NOT driven by `allExcludedAreInvestment` like the
          line under the figure is — so if the excluded accounts ever stop
          being investment accounts, this label won't follow. Deliberate.

          `normal-case tracking-normal` on the bracket so the uppercase label
          styling doesn't turn it into a wall of wide-tracked capitals. Same
          treatment as the "Not in net worth" badge in `_reorder-list.tsx`.
        */}
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[color:var(--ink-foreground)]/55">
          Net worth{' '}
          <span className="normal-case tracking-normal">
            (excluding investment accounts)
          </span>
        </p>
        <p
          className={cn(
            'mt-1 font-mono text-[38px] font-semibold leading-none tracking-tight tabular-nums',
            totalMinor < 0 && 'text-destructive',
          )}
        >
          {formatGbp(totalMinor)}
        </p>
        <p className="mt-4 text-[12px] text-[color:var(--ink-foreground)]/60">
          {allExcludedAreInvestment
            ? `Across ${includedCount} ${includedCount === 1 ? 'account' : 'accounts'} (excluding investment ${excludedCount === 1 ? 'account' : 'accounts'})`
            : `Across ${accts.length} ${accts.length === 1 ? 'account' : 'accounts'}${
                excludedCount > 0
                  ? ` · excludes ${excludedCount} ${excludedCount === 1 ? 'account' : 'accounts'}`
                  : ''
              }`}
        </p>
      </section>

      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Your accounts
          </h2>
          <p className="text-[11px] text-muted-foreground">Drag to reorder</p>
        </div>
        <ReorderableAccountList accounts={accts} />
      </section>

      <Link
        href="/accounts/new"
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-surface/40 px-4 py-3 text-[13.5px] font-semibold text-foreground transition hover:border-primary/60 hover:bg-surface hover:text-primary"
      >
        <Plus className="size-4" strokeWidth={2} />
        Add an account
      </Link>
    </div>
  );
}
