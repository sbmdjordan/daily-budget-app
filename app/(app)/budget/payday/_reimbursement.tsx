'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatGbp } from '@/lib/format';
import { setReimbursement } from './actions';

/**
 * Take the part of a deposit that was never income out of the split.
 *
 * Expenses paid on a credit card and reimbursed in the same payment arrive as
 * one lump. Splitting the lump applies every savings percentage to money that
 * is owed straight back out, so this pulls it off the top.
 */
export function ReimbursementCard({
  reimbursementMinor,
  payMinor,
  splitBaseMinor,
}: {
  reimbursementMinor: number;
  payMinor: number;
  splitBaseMinor: number;
}) {
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<'closed' | 'direct'>('closed');
  const [error, setError] = useState<string | null>(null);
  const [amountText, setAmountText] = useState(
    (reimbursementMinor / 100).toFixed(2),
  );

  const has = reimbursementMinor > 0;

  function run(fn: () => Promise<void>) {
    setError(null);
    start(async () => {
      try {
        await fn();
        setMode('closed');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Something went wrong');
      }
    });
  }

  function saveDirect() {
    const n = Math.round(parseFloat(amountText) * 100);
    if (Number.isNaN(n) || n < 0) {
      setError('Enter a valid amount.');
      return;
    }
    run(() => setReimbursement(n));
  }

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[14px] font-semibold">
            {has ? 'Reimbursement' : 'Were any of these expenses?'}
          </p>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
            {has
              ? `Splitting ${formatGbp(splitBaseMinor)}, not ${formatGbp(payMinor)}.`
              : 'Money paid back to you in the same payment. Left in, your percentages come out of money that was never yours.'}
          </p>
        </div>
        {has && mode === 'closed' && (
          <span className="shrink-0 font-mono text-[15px] font-semibold tabular-nums">
            − {formatGbp(reimbursementMinor)}
          </span>
        )}
      </div>

      {/* What the deposit actually broke down into. */}
      {has && mode === 'closed' && (
        <dl className="space-y-1.5 rounded-xl bg-background/60 p-3 text-[12px]">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">Pay</dt>
            <dd className="font-mono font-semibold tabular-nums">
              {formatGbp(splitBaseMinor)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">Expenses back</dt>
            <dd className="font-mono font-semibold tabular-nums">
              {formatGbp(reimbursementMinor)}
            </dd>
          </div>
        </dl>
      )}

      {mode === 'direct' && (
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
          <Button type="button" size="sm" onClick={saveDirect} disabled={pending}>
            Save
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setError(null);
              setMode('closed');
            }}
          >
            Cancel
          </Button>
        </div>
      )}

      {mode === 'closed' && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode('direct');
            }}
            disabled={pending}
            className="inline-flex items-center rounded-full border border-border px-3 py-1.5 text-[12px] font-semibold text-muted-foreground transition hover:border-primary/60 hover:text-primary disabled:opacity-50"
          >
            {has ? 'Change' : 'Enter the expenses paid back'}
          </button>
          {has && (
            <button
              type="button"
              onClick={() => run(() => setReimbursement(0))}
              disabled={pending}
              className="text-[11.5px] font-semibold text-muted-foreground transition hover:text-foreground disabled:opacity-50"
            >
              Remove
            </button>
          )}
        </div>
      )}

      {error && <p className="text-[12px] text-destructive">{error}</p>}
    </section>
  );
}
