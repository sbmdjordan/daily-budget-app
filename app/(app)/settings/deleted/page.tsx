import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireUserId } from '@/lib/auth/session';
import { listDeletedTransactions } from '@/lib/transactions/soft-delete';
import { formatGbp, formatShortDate } from '@/lib/format';
import { RestoreForm } from './_restore-form';

const REASON_LABEL: Record<string, string> = {
  manual: 'You deleted it',
  payday: 'Removed by a payday change',
  cover: 'Removed with a covered spend',
};

const TYPE_LABEL: Record<string, string> = {
  spend: 'Spend',
  income: 'Income',
  transfer: 'Transfer',
  adjustment: 'Balance adjustment',
};

export default async function DeletedTransactionsPage() {
  const userId = await requireUserId();
  const rows = await listDeletedTransactions(userId);

  return (
    <div className="space-y-6">
      <Link
        href="/settings"
        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground transition hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" strokeWidth={2} /> Settings
      </Link>

      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Safety net
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Deleted transactions</h1>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
          Nothing this app deletes is really gone. Anything removed lands here, and
          putting it back restores the transaction and its effect on your balance.
        </p>
      </header>

      {rows.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-border bg-surface p-6 text-center">
          <p className="text-sm text-muted-foreground">
            Nothing has been deleted. This is where it would appear.
          </p>
        </section>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div className="min-w-0">
                <p className="truncate text-[14px] font-semibold">
                  {TYPE_LABEL[r.type] ?? r.type}
                  {r.payee ? ` · ${r.payee}` : ''}
                </p>
                <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                  {r.date ? formatShortDate(r.date) : ''} ·{' '}
                  {REASON_LABEL[r.reason] ?? r.reason}
                  {r.note ? ` · ${r.note}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <span className="font-mono text-[14px] font-semibold tabular-nums">
                  {formatGbp(r.amountMinor)}
                </span>
                <RestoreForm archiveId={r.id} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
