'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { SubmitButton } from '@/components/ui/submit-button';
import { setDefaultBudgets } from './actions';

type CategoryRow = { id: string; name: string };
type GroupedCategory = { groupName: string; rows: CategoryRow[] };

function focusNextOnEnter(e: React.KeyboardEvent<HTMLInputElement>) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const form = e.currentTarget.form;
  if (!form) return;
  const inputs = Array.from(
    form.querySelectorAll<HTMLInputElement>('input[data-amount]'),
  );
  const idx = inputs.indexOf(e.currentTarget);
  const next = inputs[idx + 1];
  if (next) next.focus();
  else e.currentTarget.blur();
}

export function BudgetForm({ groups }: { groups: GroupedCategory[] }) {
  const [total, setTotal] = useState(0);

  function recompute(form: HTMLFormElement) {
    let sum = 0;
    for (const el of form.querySelectorAll<HTMLInputElement>('input[data-amount]')) {
      const v = parseFloat(el.value);
      if (!Number.isNaN(v) && v > 0) sum += v;
    }
    setTotal(sum);
  }

  return (
    <form
      action={setDefaultBudgets}
      onChange={(e) => recompute(e.currentTarget)}
      className="space-y-7 pb-40"
    >
      <div className="space-y-6">
        {groups.map((group) => (
          <section key={group.groupName} className="space-y-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {group.groupName}
            </h2>
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
              {group.rows.map((cat) => (
                <li
                  key={cat.id}
                  className="flex items-center justify-between gap-3 px-4 py-2.5"
                >
                  <label
                    htmlFor={`amount-${cat.id}`}
                    className="flex-1 truncate text-[14px] font-medium"
                  >
                    {cat.name}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[14px] text-muted-foreground">£</span>
                    <Input
                      id={`amount-${cat.id}`}
                      name={`amount-${cat.id}`}
                      type="text"
                      inputMode="decimal"
                      placeholder="0"
                      pattern="^\d+(\.\d{1,2})?$"
                      data-amount
                      onKeyDown={focusNextOnEnter}
                      className="h-9 w-24 rounded-lg text-right font-mono"
                    />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <div
        className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background/85 px-5 pt-3 backdrop-blur"
        style={{ paddingBottom: 'max(0.875rem, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto max-w-md">
          <div className="mb-3 flex items-baseline justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Monthly total
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums">
              £{total.toFixed(2)}
            </span>
          </div>
          <SubmitButton size="lg" className="h-12 w-full rounded-xl" pendingText="Saving…">
            Finish setup
          </SubmitButton>
          <p className="mt-2 text-center text-[11px] text-muted-foreground">
            Skip any you&apos;re unsure about — you can set them later.
          </p>
        </div>
      </div>
    </form>
  );
}
