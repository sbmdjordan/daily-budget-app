'use client';

import { useState } from 'react';
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SubmitButton } from '@/components/ui/submit-button';
import { cn } from '@/lib/utils';
import { createTransaction, updateTransaction } from '@/lib/transactions/actions';

type TxType = 'spend' | 'income' | 'transfer';
type Account = { id: string; name: string };
type Category = { id: string; name: string; groupName: string };
type TransferTag = { id: string; name: string };

export type QuickAddInitial = {
  id: string;
  type: TxType;
  amountMinor: number;
  accountId: string;
  transferAccountId: string | null;
  categoryId: string | null;
  date: string;
  payee: string | null;
  note: string | null;
  coveredFromAccountId: string | null;
};

const TYPES: { value: TxType; label: string }[] = [
  { value: 'spend', label: 'Spend' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
];


function minorToString(minor: number): string {
  return (minor / 100).toFixed(2);
}

export function QuickAddForm({
  accounts,
  categories,
  transferTags,
  today,
  initial,
  returnFilter,
  returnCategory,
}: {
  accounts: Account[];
  categories: Category[];
  transferTags: TransferTag[];
  /**
   * Today as `YYYY-MM-DD` in the user's own zone, worked out on the server.
   * Computing it here instead would either read UTC — which dated a morning
   * spend in Tokyo to the day before — or disagree with the server render and
   * break hydration.
   */
  today: string;
  initial?: QuickAddInitial;
  /**
   * The filtered Transactions view this form was opened from. Carried through
   * the save so you land back where you were — working the "Needs review"
   * queue otherwise drops you on "All" after every single one.
   */
  returnFilter?: string;
  returnCategory?: string;
}) {
  const isEdit = Boolean(initial);
  const [type, setType] = useState<TxType>(initial?.type ?? 'spend');

  const defaultAccountId = initial?.accountId ?? accounts[0]?.id ?? '';
  // Controlled so "Covered from" can exclude whichever account the spend came
  // out of — you can't fund a spend from the account it already left.
  const [accountId, setAccountId] = useState(defaultAccountId);
  const [covered, setCovered] = useState(Boolean(initial?.coveredFromAccountId));
  const coverOptions = accounts.filter((a) => a.id !== accountId);
  const [coveredFromId, setCoveredFromId] = useState(
    initial?.coveredFromAccountId ?? '',
  );
  const coveredFromValue =
    coverOptions.some((a) => a.id === coveredFromId)
      ? coveredFromId
      : (coverOptions[0]?.id ?? '');

  const initialSpendCategoryId =
    initial?.type === 'spend' ? initial.categoryId : null;
  const initialTransferTagId =
    initial?.type === 'transfer' ? initial.categoryId : null;
  const defaultCategoryId = initialSpendCategoryId ?? categories[0]?.id ?? '';
  const defaultTransferToId =
    initial?.transferAccountId ??
    accounts.find((a) => a.id !== defaultAccountId)?.id ??
    defaultAccountId;

  const groupedCats: Record<string, Category[]> = {};
  for (const c of categories) {
    if (!groupedCats[c.groupName]) groupedCats[c.groupName] = [];
    groupedCats[c.groupName]!.push(c);
  }

  return (
    <form
      action={isEdit ? updateTransaction : createTransaction}
      className="space-y-6"
    >
      {isEdit && initial ? (
        <input type="hidden" name="id" value={initial.id} />
      ) : null}
      <input type="hidden" name="type" value={type} />
      {returnFilter && <input type="hidden" name="returnFilter" value={returnFilter} />}
      {returnCategory && (
        <input type="hidden" name="returnCategory" value={returnCategory} />
      )}

      {/* Segmented control */}
      <div
        role="tablist"
        aria-label="Transaction type"
        className="grid grid-cols-3 gap-1 rounded-2xl border border-border bg-muted/60 p-1"
      >
        {TYPES.map((t) => (
          <button
            key={t.value}
            role="tab"
            aria-selected={type === t.value}
            type="button"
            onClick={() => setType(t.value)}
            className={cn(
              'rounded-xl py-2 text-[13px] font-semibold transition',
              type === t.value
                ? 'bg-surface text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Hero amount input */}
      <div className="space-y-2 text-center">
        <Label
          htmlFor="amount"
          className="justify-center text-[11px] uppercase tracking-[0.14em] text-muted-foreground"
        >
          Amount
        </Label>
        <div className="relative">
          <span className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-[calc(50%+3.5ch)] -translate-y-1/2 font-mono text-2xl text-muted-foreground">
            £
          </span>
          <Input
            id="amount"
            name="amount"
            type="text"
            inputMode="decimal"
            required
            placeholder="0.00"
            pattern="^\d+(\.\d{1,2})?$"
            autoFocus={!isEdit}
            defaultValue={initial ? minorToString(initial.amountMinor) : ''}
            className="h-16 rounded-2xl border-border bg-surface text-center font-mono text-3xl font-semibold tabular-nums"
          />
        </div>
      </div>

      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="accountId">
            {type === 'transfer' ? 'From account' : 'Account'}
          </Label>
          <NativeSelect
            id="accountId"
            name="accountId"
            required
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </NativeSelect>
        </div>

        {type === 'transfer' && (
          <>
            <div className="space-y-2">
              <Label htmlFor="transferAccountId">To account</Label>
              <NativeSelect
                id="transferAccountId"
                name="transferAccountId"
                required
                defaultValue={defaultTransferToId}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </NativeSelect>
            </div>

            {transferTags.length > 0 && (
              <div className="space-y-2">
                <Label htmlFor="categoryId">Tag (optional)</Label>
                <NativeSelect
                  id="categoryId"
                  name="categoryId"
                  defaultValue={initialTransferTagId ?? ''}
                >
                  <option value="">— None —</option>
                  {transferTags.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
          </>
        )}

        {type === 'spend' && (
          <div className="space-y-2">
            <Label htmlFor="categoryId">Category</Label>
            <NativeSelect
              id="categoryId"
              name="categoryId"
              required
              defaultValue={defaultCategoryId}
            >
              {Object.entries(groupedCats).map(([groupName, cats]) => (
                <optgroup key={groupName} label={groupName}>
                  {cats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </NativeSelect>
          </div>
        )}

        {type === 'spend' && (
          <div className="space-y-2 rounded-2xl border border-border bg-surface/60 p-4">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={covered}
                onChange={(e) => setCovered(e.target.checked)}
                disabled={coverOptions.length === 0}
                className="mt-0.5 size-4 shrink-0 rounded border-input accent-[color:var(--primary)] disabled:opacity-50"
              />
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold">
                  Covered from another account
                </span>
                <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted-foreground">
                  You moved money in from savings to pay for this. It won&apos;t
                  count against your budget.
                </span>
              </span>
            </label>

            {covered && coverOptions.length > 0 && (
              <div className="space-y-2 pt-1">
                <Label htmlFor="coveredFromAccountId">Moved in from</Label>
                <NativeSelect
                  id="coveredFromAccountId"
                  name="coveredFromAccountId"
                  required
                  value={coveredFromValue}
                  onChange={(e) => setCoveredFromId(e.target.value)}
                >
                  {coverOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </NativeSelect>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  Records the transfer for you, so don&apos;t log it separately.
                  Move the real money first if you haven&apos;t already.
                </p>
              </div>
            )}
            {/* The field must post on every spend save, so unticking (or having
                no account left to cover from) clears the cover on an edit
                rather than silently leaving the old one in place. */}
            {!(covered && coverOptions.length > 0) && (
              <input type="hidden" name="coveredFromAccountId" value="" />
            )}
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="date">Date</Label>
          <Input
            id="date"
            name="date"
            type="date"
            required
            defaultValue={initial?.date ?? today}
            className="h-11 font-mono"
          />
        </div>

        {type !== 'transfer' && (
          <div className="space-y-2">
            <Label htmlFor="payee">Payee (optional)</Label>
            <Input
              id="payee"
              name="payee"
              type="text"
              maxLength={80}
              placeholder="e.g. Tesco"
              defaultValue={initial?.payee ?? ''}
              className="h-11"
            />
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="note">Note (optional)</Label>
          <Input
            id="note"
            name="note"
            type="text"
            maxLength={200}
            defaultValue={initial?.note ?? ''}
            className="h-11"
          />
        </div>
      </div>

      <div className="flex gap-3 pt-1">
        <Link
          href={isEdit ? `/transactions/${initial?.id}` : '/budget'}
          className={cn(
            buttonVariants({ variant: 'outline', size: 'lg' }),
            'h-11 flex-1 rounded-xl',
          )}
        >
          Cancel
        </Link>
        <SubmitButton
          size="lg"
          className="h-11 flex-1 rounded-xl"
          pendingText={isEdit ? 'Updating…' : 'Saving…'}
        >
          {isEdit ? 'Update' : 'Save'}
        </SubmitButton>
      </div>
    </form>
  );
}

function NativeSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(
        'h-11 w-full rounded-xl border border-input bg-surface px-3.5 text-[15px] shadow-sm transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none',
        props.className,
      )}
    />
  );
}
