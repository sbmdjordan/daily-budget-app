'use client';

import { useState, useTransition } from 'react';
import { disconnectMonzo } from './actions';

export function DisconnectButton() {
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="text-[13px] font-medium text-muted-foreground transition hover:text-destructive"
      >
        Disconnect Monzo
      </button>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4">
      <p className="text-[13px] leading-relaxed text-foreground">
        Disconnect Monzo? Unlinks every account and stops syncing. Nothing
        already imported is deleted.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="flex-1 rounded-xl border border-border bg-surface px-4 py-2.5 text-[13.5px] font-semibold transition hover:bg-muted/60"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => startTransition(async () => { await disconnectMonzo(); setConfirming(false); })}
          className="flex-1 rounded-xl border border-transparent bg-destructive/10 px-4 py-2.5 text-[13.5px] font-semibold text-destructive transition hover:bg-destructive/20 disabled:opacity-50"
        >
          {pending ? 'Disconnecting…' : 'Yes, disconnect'}
        </button>
      </div>
    </div>
  );
}
