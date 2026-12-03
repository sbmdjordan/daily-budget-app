'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SubmitButton } from '@/components/ui/submit-button';
import { recordPayday } from './actions';

type Account = { id: string; name: string };

export function AmountForm({
  defaultAmount,
  accounts,
  defaultAccountId,
  replaceCurrent = false,
}: {
  defaultAmount?: string;
  accounts: Account[];
  defaultAccountId?: string | null;
  /**
   * True only when this form was opened by "New amount" on a payday already on
   * record — i.e. correct that payday, undoing its income and bucket transfers.
   * False for a first log or after Clear, where the previous cycle (if any) is
   * history and must be left alone.
   */
  replaceCurrent?: boolean;
}) {
  return (
    <form action={recordPayday} className="space-y-5">
      {replaceCurrent && <input type="hidden" name="replaceCurrent" value="1" />}
      {/* Hero amount input — same pattern as transactions/new */}
      <div className="space-y-2 text-center">
        <Label
          htmlFor="amount"
          className="justify-center text-[11px] uppercase tracking-[0.14em] text-muted-foreground"
        >
          Amount paid
        </Label>
        {/* The WHOLE deposit, including anything being paid back. Entering a
            pay-only figure with expenses already taken off by hand would have
            the reimbursement deducted a second time. The app takes it off; the
            user must not. */}
        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
          The full amount that landed, including any expenses being paid back.
        </p>
        <div className="relative">
          <span className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-[calc(50%+3.5ch)] -translate-y-1/2 font-mono text-2xl text-muted-foreground">
            £
          </span>
          <Input
            id="amount"
            name="amount"
            type="text"
            inputMode="decimal"
            autoFocus
            required
            placeholder="2500.00"
            pattern="^\d+(\.\d{1,2})?$"
            defaultValue={defaultAmount}
            className="h-16 rounded-2xl border-border bg-surface text-center font-mono text-3xl font-semibold tabular-nums"
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="accountId" className="text-[13.5px] font-medium">
          Which account did it land in?
        </Label>
        <select
          id="accountId"
          name="accountId"
          required
          defaultValue={defaultAccountId ?? ''}
          className="h-11 w-full rounded-xl border border-input bg-surface px-3.5 text-[15px] shadow-sm transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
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
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          Recorded as income here. Then mark each split &quot;Transferred&quot; as
          you move the money in real life.
        </p>
      </div>

      <SubmitButton size="lg" className="h-12 w-full rounded-xl" pendingText="Saving…">
        Show me the split
      </SubmitButton>
    </form>
  );
}
