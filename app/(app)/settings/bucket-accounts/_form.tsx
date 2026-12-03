'use client';

import { useState } from 'react';
import { SubmitButton } from '@/components/ui/submit-button';
import { saveBucketAccounts } from './actions';
import type { BucketDef } from '@/lib/budget/buckets';
import type { PaydayBucketKey } from '@/lib/db/schema';

type Account = { id: string; name: string };

export function BucketAccountsForm({
  buckets,
  accounts,
  initial,
}: {
  buckets: BucketDef[];
  accounts: Account[];
  initial: Partial<Record<PaydayBucketKey, string>>;
}) {
  const [selections, setSelections] = useState<Partial<Record<PaydayBucketKey, string>>>(() =>
    Object.fromEntries(buckets.map((b) => [b.key, initial[b.key] ?? ''])),
  );

  const payload = JSON.stringify(selections);

  return (
    <form action={saveBucketAccounts} className="space-y-5">
      <input type="hidden" name="payload" value={payload} />

      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
        {buckets.map((b) => (
          <li key={b.key} className="space-y-2 px-4 py-3.5">
            <div>
              <p className="text-[14px] font-semibold">{b.label}</p>
              <p className="text-[11.5px] text-muted-foreground">{b.sub}</p>
            </div>
            <select
              value={selections[b.key] ?? ''}
              onChange={(e) =>
                setSelections((s) => ({ ...s, [b.key]: e.target.value }))
              }
              className="h-11 w-full rounded-xl border border-input bg-surface px-3.5 text-[15px] shadow-sm transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
            >
              <option value="">Choose each time</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>

      <SubmitButton size="lg" className="h-12 w-full rounded-xl" pendingText="Saving…">
        Save defaults
      </SubmitButton>
    </form>
  );
}
