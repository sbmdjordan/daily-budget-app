'use client';

import { useTransition } from 'react';
import { setAccountNetWorthInclusion } from '@/lib/accounts/actions';
import { cn } from '@/lib/utils';

export function NetWorthToggle({
  accountId,
  excluded,
}: {
  accountId: string;
  excluded: boolean;
}) {
  const [pending, startTransition] = useTransition();

  function toggle(next: boolean) {
    startTransition(async () => {
      await setAccountNetWorthInclusion(accountId, next);
    });
  }

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
      <div>
        <h2 className="text-[14px] font-semibold">Count in net worth</h2>
        <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
          Turn off for money that&apos;s spoken for, like a tax pot — it&apos;ll
          still show in your account list, just not in the net worth total.
        </p>
      </div>
      <div
        role="radiogroup"
        aria-label="Count in net worth"
        className={cn(
          'grid grid-cols-2 gap-1 rounded-2xl border border-border bg-muted/60 p-1',
          pending && 'opacity-70',
        )}
      >
        <button
          type="button"
          role="radio"
          aria-checked={excluded}
          disabled={pending}
          onClick={() => toggle(true)}
          className={cn(
            'rounded-xl py-2 text-[13px] font-semibold transition disabled:pointer-events-none',
            excluded
              ? 'bg-ink text-[color:var(--ink-foreground)] shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          No
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={!excluded}
          disabled={pending}
          onClick={() => toggle(false)}
          className={cn(
            'rounded-xl py-2 text-[13px] font-semibold transition disabled:pointer-events-none',
            !excluded
              ? 'bg-ink text-[color:var(--ink-foreground)] shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          Yes
        </button>
      </div>
    </section>
  );
}
