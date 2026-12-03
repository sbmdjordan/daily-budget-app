import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, desc, eq, or } from 'drizzle-orm';
import { ArrowLeft } from 'lucide-react';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import {
  categories,
  financialAccounts,
  transactions,
} from '@/lib/db/schema';
import { formatGbp } from '@/lib/format';
import { adjustAccountBalance, renameAccount } from '@/lib/accounts/actions';
import { Input } from '@/components/ui/input';
import { SubmitButton } from '@/components/ui/submit-button';
import { cn } from '@/lib/utils';
import { RemoveAccountForm } from './_remove-form';
import { NetWorthToggle } from './_net-worth-toggle';

const TYPE_LABEL: Record<string, string> = {
  checking: 'Current',
  savings: 'Savings',
  credit: 'Credit',
  cash: 'Cash',
  investment: 'Investment',
};

export default async function AccountDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const userId = await requireUserId();

  // Both reads are scoped by userId and neither needs the other's result.
  const [accounts, txns] = await Promise.all([
    db
      .select()
      .from(financialAccounts)
      .where(and(eq(financialAccounts.id, id), eq(financialAccounts.userId, userId)))
      .limit(1),
    db
      .select({
        id: transactions.id,
        type: transactions.type,
        amountMinor: transactions.amountMinor,
        date: transactions.date,
        payee: transactions.payee,
        note: transactions.note,
        categoryId: transactions.categoryId,
        categoryName: categories.name,
        accountId: transactions.accountId,
        transferAccountId: transactions.transferAccountId,
      })
      .from(transactions)
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .where(
        and(
          eq(transactions.userId, userId),
          or(eq(transactions.accountId, id), eq(transactions.transferAccountId, id)),
        ),
      )
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(50),
  ]);

  const acct = accounts[0];
  if (!acct) notFound();

  return (
    <div className="space-y-6">
      <Link
        href="/accounts"
        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground transition hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" strokeWidth={2} /> Accounts
      </Link>

      {/* Hero: account name + big balance on the navy surface */}
      <header className="rounded-3xl bg-ink p-5 text-[color:var(--ink-foreground)] shadow-[0_18px_40px_-24px_rgba(0,16,38,0.45)]">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[color:var(--ink-foreground)]/55">
          {TYPE_LABEL[acct.type] ?? acct.type}
        </p>
        <h1 className="mt-1 text-[22px] font-semibold tracking-tight">{acct.name}</h1>
        <p
          className={cn(
            'mt-3 font-mono text-[38px] font-semibold leading-none tracking-tight tabular-nums',
            acct.balanceMinor < 0 && 'text-destructive',
          )}
        >
          {formatGbp(acct.balanceMinor)}
        </p>
      </header>

      <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
        <div>
          <h2 className="text-[14px] font-semibold">Rename</h2>
          <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
            Change what this account is called. Its balance and history stay
            exactly as they are.
          </p>
        </div>
        <form action={renameAccount} className="flex gap-2">
          <input type="hidden" name="accountId" value={acct.id} />
          <Input
            name="name"
            type="text"
            required
            maxLength={50}
            defaultValue={acct.name}
            className="flex-1"
          />
          <SubmitButton size="sm" pendingText="Saving…">
            Save
          </SubmitButton>
        </form>
      </section>

      <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
        <div>
          <h2 className="text-[14px] font-semibold">Adjust balance</h2>
          <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
            Set what the account is actually worth right now. The difference is
            recorded as an adjustment and won&apos;t count as income or spending.
          </p>
        </div>
        <form action={adjustAccountBalance} className="flex gap-2">
          <input type="hidden" name="accountId" value={acct.id} />
          <Input
            name="newBalance"
            type="text"
            inputMode="decimal"
            required
            placeholder="New balance"
            pattern="^-?\d+(\.\d{1,2})?$"
            defaultValue={(acct.balanceMinor / 100).toFixed(2)}
            className="flex-1 font-mono"
          />
          <SubmitButton size="sm" pendingText="Updating…">
            Update
          </SubmitButton>
        </form>
      </section>

      <NetWorthToggle accountId={acct.id} excluded={acct.excludeFromNetWorth} />

      <section className="space-y-2.5">
        <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Recent activity
        </h2>
        {txns.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border bg-surface p-5 text-center text-sm text-muted-foreground">
            No transactions yet for this account.
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {txns.map((t) => {
              const isOutflow =
                t.type === 'spend' ||
                (t.type === 'transfer' && t.accountId === id);
              const isInflow =
                t.type === 'income' ||
                (t.type === 'transfer' && t.transferAccountId === id);
              const signedAmount =
                t.type === 'adjustment'
                  ? t.amountMinor
                  : isOutflow
                    ? -t.amountMinor
                    : isInflow
                      ? t.amountMinor
                      : t.amountMinor;
              const label =
                t.type === 'transfer'
                  ? 'Transfer'
                  : t.type === 'adjustment'
                    ? 'Balance adjustment'
                    : (t.categoryName ?? t.payee ?? '');
              return (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-3 px-4 py-3.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-semibold">
                      {label || (t.type === 'income' ? 'Income' : 'Spend')}
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                      {t.date}
                      {t.payee && t.type !== 'transfer' ? ` · ${t.payee}` : ''}
                    </p>
                  </div>
                  <span
                    className={cn(
                      'font-mono text-[14px] font-semibold tabular-nums',
                      signedAmount < 0 && 'text-destructive',
                      signedAmount > 0 && 'text-good',
                    )}
                  >
                    {signedAmount > 0 ? '+' : ''}
                    {formatGbp(signedAmount)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="border-t border-border pt-5">
        <RemoveAccountForm accountId={acct.id} />
      </div>
    </div>
  );
}
