'use client';

import { useState, useTransition } from 'react';
import { Plus, X } from 'lucide-react';
import { addPlayTopUp, removePlayTopUp } from './payday/actions';
import { formatGbp } from '@/lib/format';

type Account = { id: string; name: string };
type TopUp = {
  txnId: string;
  accountId: string;
  accountName: string;
  amountMinor: number;
};

export function PlayTopUps({
  accounts,
  topUps,
}: {
  accounts: Account[];
  topUps: TopUp[];
}) {
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set('accountId', accountId);
        fd.set('amount', amount);
        await addPlayTopUp(fd);
        setAmount('');
        setOpen(false);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Something went wrong');
      }
    });
  }

  function undo(txnId: string) {
    startTransition(async () => {
      await removePlayTopUp(txnId);
    });
  }

  if (accounts.length === 0 && topUps.length === 0) return null;

  return (
    <section className="space-y-2.5">
      {topUps.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
          {topUps.map((t) => (
            <li
              key={t.txnId}
              className="flex items-center justify-between gap-3 px-4 py-3"
            >
              <p className="min-w-0 truncate text-[13px] text-muted-foreground">
                Added from{' '}
                <span className="font-medium text-foreground">{t.accountName}</span>
              </p>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="font-mono text-[13.5px] font-semibold tabular-nums text-good">
                  +{formatGbp(t.amountMinor)}
                </span>
                <button
                  type="button"
                  onClick={() => undo(t.txnId)}
                  disabled={pending}
                  aria-label={`Undo top-up from ${t.accountName}`}
                  className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-50"
                >
                  <X className="size-3.5" strokeWidth={2} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {accounts.length === 0 ? null : open ? (
        <div className="space-y-3 rounded-2xl border border-border bg-surface p-4">
          <p className="text-[13px] font-semibold">Move money from…</p>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="h-11 w-full rounded-xl border border-input bg-surface px-3.5 text-[15px] shadow-sm transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-2 rounded-xl border border-input bg-surface px-3.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/40">
            <span className="text-sm text-muted-foreground">£</span>
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
              placeholder="50.00"
              autoFocus
              className="h-11 flex-1 bg-transparent font-mono text-[15px] outline-none"
            />
          </div>
          {error && <p className="text-[12px] text-destructive">{error}</p>}
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Records a transfer into your main account and adds the same
            amount to Play money for this payday. Move the real money to
            match.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
              className="flex-1 rounded-xl border border-border bg-surface px-4 py-2.5 text-[13.5px] font-semibold transition hover:bg-muted/60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={pending || !amount || !accountId}
              className="flex-1 rounded-xl bg-primary px-4 py-2.5 text-[13.5px] font-semibold text-primary-foreground transition disabled:opacity-50"
            >
              {pending ? 'Adding…' : 'Add to Play money'}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border bg-surface/40 px-4 py-3 text-[13px] font-semibold text-muted-foreground transition hover:border-primary/60 hover:bg-surface hover:text-primary"
        >
          <Plus className="size-4" strokeWidth={2} />
          Add to Play money
        </button>
      )}
    </section>
  );
}
