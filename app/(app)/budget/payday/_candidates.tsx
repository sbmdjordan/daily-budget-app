'use client';

import { SubmitButton } from '@/components/ui/submit-button';
import type { PaydayCandidate } from '@/lib/budget/queries';
import { formatGbp, formatShortDate } from '@/lib/format';
import { adoptPaydayFromTransaction, dismissPaydayCandidate } from './actions';

/**
 * "Was this your pay?" — offers income that's already in the app as the start
 * of a new pay cycle.
 *
 * Confirming adopts that exact row: no amount to re-type, and no second income
 * transaction for money the bank sync already recorded. Dismissing is how a
 * refund or a friend paying you back stops being offered.
 *
 * Deliberately a tap rather than automatic. The app can't tell a salary from a
 * large refund with any confidence, and guessing wrong would reset the Play pot
 * and start prompting bucket transfers that were never made.
 */
export function PaydayCandidates({ candidates }: { candidates: PaydayCandidate[] }) {
  if (candidates.length === 0) return null;
  const single = candidates.length === 1;

  return (
    <section className="space-y-3 rounded-2xl border border-primary/30 bg-primary/5 p-4">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
          Payday
        </p>
        <p className="mt-1 text-[14px] font-semibold">
          {single ? 'Looks like you were paid' : 'Was one of these your pay?'}
        </p>
        <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
          {single
            ? 'This already landed in your account. Confirm it to start a new pay cycle and split it.'
            : 'These all landed in your account. Pick the one that was your pay.'}
        </p>
      </div>

      <ul className="space-y-2.5">
        {candidates.map((c) => (
          <li
            key={c.id}
            className="space-y-2.5 rounded-xl border border-border bg-surface p-3"
          >
            <div className="flex items-baseline justify-between gap-3">
              <p className="font-mono text-[19px] font-semibold tabular-nums">
                {formatGbp(c.amountMinor)}
              </p>
              <p className="text-[12px] text-muted-foreground">
                {formatShortDate(c.date)}
              </p>
            </div>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {c.payee ?? 'No payee'} · {c.accountName}
              {c.source === 'monzo' ? ' · from Monzo' : ''}
            </p>
            <div className="flex items-center gap-2">
              <form action={adoptPaydayFromTransaction.bind(null, c.id)} className="flex-1">
                <SubmitButton className="h-10 w-full rounded-lg" pendingText="Setting up…">
                  That was my pay
                </SubmitButton>
              </form>
              <form action={dismissPaydayCandidate.bind(null, c.id)}>
                <SubmitButton
                  variant="ghost"
                  className="h-10 rounded-lg text-muted-foreground"
                  pendingText="…"
                >
                  Not my pay
                </SubmitButton>
              </form>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
