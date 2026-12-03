'use client';

import { useState, useTransition } from 'react';
import { linkAccount, unlinkAccount, syncNow, reconcileNow } from './actions';
import { cn } from '@/lib/utils';
import { formatGbp } from '@/lib/format';
import type { SyncAttention, SyncResult } from '@/lib/monzo/sync';
import type { ReconcileOutcome } from '@/lib/monzo/reconcile-account';

type Account = {
  id: string;
  name: string;
  monzoAccountId: string | null;
  syncFromDate: string | null;
  lastSyncedAt: Date | null;
};

type MonzoAccount = { id: string; description: string; type: string };


export function MonzoLinkForm({
  accounts,
  monzoAccounts,
  today,
}: {
  accounts: Account[];
  monzoAccounts: MonzoAccount[];
  /** Today in the user's own zone, from the server. See `QuickAddForm`. */
  today: string;
}) {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
      {accounts.map((a) => (
        <AccountRow key={a.id} account={a} monzoAccounts={monzoAccounts} today={today} />
      ))}
    </ul>
  );
}

function AccountRow({
  account,
  monzoAccounts,
  today,
}: {
  account: Account;
  monzoAccounts: MonzoAccount[];
  today: string;
}) {
  const [pending, startTransition] = useTransition();
  const [reconciling, startReconcile] = useTransition();
  const [picking, setPicking] = useState(false);
  const [monzoId, setMonzoId] = useState(monzoAccounts[0]?.id ?? '');
  const [syncFrom, setSyncFrom] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SyncResult | null>(null);
  const [reconcile, setReconcile] = useState<ReconcileOutcome | null>(null);

  const linkedName = account.monzoAccountId
    ? (monzoAccounts.find((m) => m.id === account.monzoAccountId)?.description ?? 'Linked account')
    : null;

  function confirmLink() {
    setError(null);
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set('financialAccountId', account.id);
        fd.set('monzoAccountId', monzoId);
        fd.set('syncFromDate', syncFrom);
        await linkAccount(fd);
        setPicking(false);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Something went wrong');
      }
    });
  }

  function doUnlink() {
    startTransition(async () => {
      await unlinkAccount(account.id);
      setResult(null);
    });
  }

  function doSync() {
    startTransition(async () => {
      const r = await syncNow(account.id);
      setResult(r);
    });
  }

  function doReconcile() {
    setReconcile(null);
    startReconcile(async () => {
      const r = await reconcileNow(account.id);
      setReconcile(r);
    });
  }

  return (
    <li className={cn('space-y-2.5 px-4 py-3.5', pending && 'opacity-70')}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[14px] font-semibold">{account.name}</p>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            {linkedName ? `Linked to ${linkedName}` : 'Not linked'}
            {account.lastSyncedAt
              ? ` · last synced ${new Date(account.lastSyncedAt).toLocaleString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}`
              : ''}
          </p>
        </div>
        {linkedName ? (
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={doSync}
              disabled={pending || reconciling}
              className="rounded-full border border-border px-3 py-1.5 text-[12px] font-semibold text-foreground transition hover:border-primary/60 hover:text-primary disabled:opacity-50"
            >
              {pending ? 'Syncing…' : 'Sync now'}
            </button>
            <button
              type="button"
              onClick={doReconcile}
              disabled={pending || reconciling}
              className="rounded-full border border-border px-3 py-1.5 text-[12px] font-semibold text-foreground transition hover:border-primary/60 hover:text-primary disabled:opacity-50"
            >
              {reconciling ? 'Checking…' : 'Check vs Monzo'}
            </button>
            <button
              type="button"
              onClick={doUnlink}
              disabled={pending || reconciling}
              className="rounded-full border border-border px-3 py-1.5 text-[12px] font-medium text-muted-foreground transition hover:text-foreground disabled:opacity-50"
            >
              Unlink
            </button>
          </div>
        ) : monzoAccounts.length > 0 ? (
          <button
            type="button"
            onClick={() => setPicking((v) => !v)}
            className="shrink-0 rounded-full border border-border px-3 py-1.5 text-[12px] font-semibold text-foreground transition hover:border-primary/60 hover:text-primary"
          >
            Link
          </button>
        ) : null}
      </div>

      {picking && !linkedName && (
        <div className="space-y-2.5 rounded-xl border border-border bg-background/60 p-3">
          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-foreground">Which Monzo account?</label>
            <select
              value={monzoId}
              onChange={(e) => setMonzoId(e.target.value)}
              className="h-10 w-full rounded-lg border border-input bg-surface px-3 text-[14px]"
            >
              {monzoAccounts.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.description} ({m.type})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-foreground">Sync transactions from</label>
            <input
              type="date"
              value={syncFrom}
              onChange={(e) => setSyncFrom(e.target.value)}
              className="h-10 w-full rounded-lg border border-input bg-surface px-3 text-[14px]"
            />
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Only transactions on or after this date are ever imported —
              nothing before it is touched, so anything you already entered
              by hand stays exactly as it is.
            </p>
          </div>
          {error && <p className="text-[12px] text-destructive">{error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPicking(false)}
              className="flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-[13px] font-semibold transition hover:bg-muted/60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={confirmLink}
              disabled={pending || !monzoId}
              className="flex-1 rounded-lg bg-primary px-3 py-2 text-[13px] font-semibold text-primary-foreground transition disabled:opacity-50"
            >
              Confirm link
            </button>
          </div>
        </div>
      )}

      {result && <SyncSummary result={result} />}

      {reconcile && <ReconcilePanel outcome={reconcile} />}
    </li>
  );
}

/** Why sync left an amended amount for a human to deal with. */
const ATTENTION_REASON: Record<SyncAttention['reason'], string> = {
  covered:
    'covered from another account, so the paired transfer has to be rebuilt with it — edit the spend',
  payday: 'the income this payday was taken from — re-confirm your payday after correcting it',
  'type-changed': 'the money changed direction, so its category no longer describes it',
};

/**
 * What the sync did. Corrections are shown rather than applied silently: this
 * is the one place the app changes an amount the user didn't type, and a money
 * figure moving on its own with nothing to explain it reads as a bug.
 */
function SyncSummary({ result }: { result: SyncResult }) {
  if (result.error) return <p className="text-[12px] text-destructive">{result.error}</p>;

  return (
    <div className="space-y-2">
      <p className="text-[12px] text-muted-foreground">
        Synced: {result.imported} imported, {result.corrected} corrected, {result.skipped} skipped.
      </p>

      {result.corrected > 0 && (
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">
            {result.corrected} amount{result.corrected === 1 ? '' : 's'} updated
          </span>{' '}
          to what Monzo actually settled at. Card payments are authorised at an estimate and settle
          later, and the balance has been adjusted by the difference.
        </p>
      )}

      {result.needsAttention.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2">
          <p className="text-[12px] font-semibold text-amber-700 dark:text-amber-500">
            {result.needsAttention.length} amount{result.needsAttention.length === 1 ? '' : 's'}{' '}
            changed on Monzo but {result.needsAttention.length === 1 ? 'was' : 'were'} left for you
          </p>
          <ul className="space-y-1">
            {result.needsAttention.map((a) => (
              <li key={a.externalId} className="text-[12px] leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">{a.payee ?? 'Unknown'}</span>,{' '}
                {a.date} — app has {formatGbp(a.storedMinor, true)}, Monzo settled{' '}
                {formatGbp(a.monzoMinor, true)}. Not changed automatically because it&apos;s{' '}
                {ATTENTION_REASON[a.reason]}.
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ReconcilePanel({ outcome }: { outcome: ReconcileOutcome }) {
  if (!outcome.ok) {
    return <p className="text-[12px] text-destructive">{outcome.error}</p>;
  }

  const r = outcome.report;
  const inSync = r.driftMinor === 0;

  // The few payments most likely behind a gap, biggest first. Nothing else is
  // shown: the full breakdown was too much to read on a phone.
  const suspects = [
    ...r.missingFromApp.map((t) => ({
      key: t.externalId,
      left: `${t.payee ?? 'Unknown'} · ${t.date}`,
      right: `Monzo ${formatGbp(t.amountMinor, true)}, not in app`,
      weight: Math.abs(t.driftContributionMinor),
    })),
    ...r.amountMismatches.map((m) => ({
      key: m.externalId,
      left: `${m.payee ?? 'Unknown'} · ${m.date}`,
      right: `app ${formatGbp(m.appAmountMinor, true)}, Monzo ${formatGbp(m.monzoAmountMinor, true)}`,
      weight: Math.abs(m.driftContributionMinor),
    })),
  ]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 3);

  return (
    <div
      className={cn(
        'space-y-2.5 rounded-xl border p-3.5',
        inSync ? 'border-border bg-background/60' : 'border-amber-500/40 bg-amber-500/5',
      )}
    >
      <p className="text-[17px] font-semibold tracking-tight">
        {inSync ? (
          <span className="text-emerald-600">Matches Monzo ✓</span>
        ) : (
          <span className="text-amber-700 dark:text-amber-500">
            {formatGbp(Math.abs(r.driftMinor), true)} out
            <span className="ml-1.5 text-[12px] font-medium text-muted-foreground">
              ({r.driftMinor > 0 ? 'app higher' : 'Monzo higher'})
            </span>
          </span>
        )}
      </p>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12.5px]">
        <dt className="text-muted-foreground">App</dt>
        <dd className="text-right font-medium tabular-nums">{formatGbp(r.appBalanceMinor, true)}</dd>
        <dt className="text-muted-foreground">Monzo</dt>
        <dd className="text-right font-medium tabular-nums">
          {formatGbp(r.monzoBalanceMinor, true)}
        </dd>
      </dl>

      {!inSync && suspects.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11.5px] font-semibold text-foreground">Check these</p>
          <ul className="space-y-1">
            {suspects.map((row) => (
              <li key={row.key} className="flex items-start justify-between gap-3 text-[12px]">
                <span className="min-w-0 truncate text-muted-foreground">{row.left}</span>
                <span className="shrink-0 tabular-nums">{row.right}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!inSync && suspects.length === 0 && (
        <p className="text-[12px] text-muted-foreground">
          Couldn&apos;t tie it to a payment. Fix it with a balance adjustment on the account.
        </p>
      )}
    </div>
  );
}
