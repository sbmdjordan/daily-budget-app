'use client';

import { useState, useTransition } from 'react';
import { Check, Pencil } from 'lucide-react';
import type { PaydayBucketKey } from '@/lib/db/schema';
import type { AdjustableBucket } from '@/lib/budget/payday';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatGbp } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  resetBucketAmount,
  setBucketAmount,
  toggleBucketTransferred,
} from './actions';

type Account = { id: string; name: string };

export type SplitRow = {
  key: PaydayBucketKey;
  label: string;
  sub: string;
  adjustable: boolean;
  amountMinor: number;
  overridden: boolean;
  transferred: boolean;
  accountId: string | null;
};

export function PaydaySplitView({
  rows,
  reservedMinor,
  accounts,
}: {
  rows: SplitRow[];
  reservedMinor: number;
  accounts: Account[];
}) {
  const spendRows = rows.filter((r) => r.key !== 'play');
  const playRow = rows.find((r) => r.key === 'play');

  return (
    <section className="space-y-2.5">
      <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        Split
      </h2>
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
        {spendRows.map((r) => (
          <BucketRowItem key={r.key} row={r} accounts={accounts} />
        ))}
        {reservedMinor > 0 && (
          <li className="flex items-center justify-between gap-3 px-4 py-3.5">
            <div className="min-w-0">
              <p className="text-[14px] font-semibold">Reserved expenses</p>
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                Stays in your main account
              </p>
            </div>
            <span className="font-mono text-[15px] font-semibold tabular-nums">
              {formatGbp(reservedMinor)}
            </span>
          </li>
        )}
        {playRow && <BucketRowItem row={playRow} accounts={accounts} emphasised />}
      </ul>
    </section>
  );
}

function BucketRowItem({
  row,
  accounts,
  emphasised,
}: {
  row: SplitRow;
  accounts: Account[];
  emphasised?: boolean;
}) {
  const [pending, start] = useTransition();
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acctChoice, setAcctChoice] = useState(row.accountId ?? '');
  const [amountText, setAmountText] = useState((row.amountMinor / 100).toFixed(2));

  const destName = row.accountId
    ? (accounts.find((a) => a.id === row.accountId)?.name ?? null)
    : null;

  // A reimbursement is settled by paying the card it was spent on, not by
  // moving money into a savings pot, so it says so.
  const isReimbursement = row.key === 'reimbursement';
  const doneLabel = isReimbursement ? 'Paid' : 'Transferred';
  const todoLabel = isReimbursement ? 'Mark paid' : 'Mark transferred';

  function run(fn: () => Promise<void>) {
    setError(null);
    start(async () => {
      try {
        await fn();
        setPicking(false);
        setEditing(false);
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Something went wrong';
        setError(msg === 'PICK_ACCOUNT' ? 'Pick an account first.' : msg);
      }
    });
  }

  function onTransferClick() {
    if (row.transferred || row.accountId) {
      run(() => toggleBucketTransferred(row.key));
    } else {
      setError(null);
      setPicking(true);
    }
  }

  function confirmPick() {
    if (!acctChoice) {
      setError('Pick an account.');
      return;
    }
    run(() => toggleBucketTransferred(row.key, acctChoice));
  }

  function saveAmount() {
    const n = Math.round(parseFloat(amountText) * 100);
    if (Number.isNaN(n) || n < 0) {
      setError('Enter a valid amount.');
      return;
    }
    run(() => setBucketAmount(row.key as AdjustableBucket, n));
  }

  return (
    <li className={cn('space-y-2.5 px-4 py-3.5', pending && 'opacity-70')}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[14px] font-semibold">
            {row.label}
            {row.overridden && (
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                edited
              </span>
            )}
          </p>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">{row.sub}</p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={cn(
              'font-mono tabular-nums',
              emphasised ? 'text-[18px] font-semibold' : 'text-[15px] font-semibold',
            )}
          >
            {formatGbp(row.amountMinor)}
          </span>
          {row.adjustable && !row.transferred && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setAmountText((row.amountMinor / 100).toFixed(2));
                setEditing((v) => !v);
              }}
              aria-label={`Change ${row.label} amount`}
              className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
            >
              <Pencil className="size-3.5" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* Transferred toggle + destination hint */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onTransferClick}
          disabled={pending}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold transition disabled:opacity-50',
            row.transferred
              ? 'bg-[color:var(--good)]/15 text-[color:var(--good)] hover:bg-[color:var(--good)]/25'
              : 'border border-border text-muted-foreground hover:border-primary/60 hover:text-primary',
          )}
        >
          {row.transferred ? (
            <>
              <Check className="size-3.5" strokeWidth={2.5} /> {doneLabel}
            </>
          ) : (
            todoLabel
          )}
        </button>
        {destName && (
          <span className="text-[11px] text-muted-foreground">→ {destName}</span>
        )}
      </div>

      {/* Inline account picker (first transfer of a bucket) */}
      {picking && (
        <div className="space-y-2 rounded-xl border border-border bg-background/60 p-3">
          <p className="text-[12px] font-medium text-foreground">
            {isReimbursement
              ? 'Which card did you pay it off on?'
              : 'Which pot did you move it to?'}
          </p>
          <select
            value={acctChoice}
            onChange={(e) => setAcctChoice(e.target.value)}
            className="h-10 w-full rounded-lg border border-input bg-surface px-3 text-[14px]"
          >
            <option value="" disabled>
              Select an account…
            </option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              onClick={confirmPick}
              disabled={pending}
              className="flex-1"
            >
              Confirm transfer
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setPicking(false)}
              className="flex-1"
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Inline amount editor */}
      {editing && (
        <div className="space-y-2 rounded-xl border border-border bg-background/60 p-3">
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">£</span>
            <Input
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              type="text"
              inputMode="decimal"
              pattern="^\d+(\.\d{1,2})?$"
              className="h-10 flex-1 font-mono"
              autoFocus
            />
            <Button type="button" size="sm" onClick={saveAmount} disabled={pending}>
              Save
            </Button>
          </div>
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-muted-foreground">
              Spare goes to Play money; raise it too high and it&apos;ll stop you.
            </p>
            {row.overridden && (
              <button
                type="button"
                onClick={() => run(() => resetBucketAmount(row.key as AdjustableBucket))}
                className="text-[11px] font-semibold text-primary hover:underline"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      {error && <p className="text-[12px] text-destructive">{error}</p>}
    </li>
  );
}
