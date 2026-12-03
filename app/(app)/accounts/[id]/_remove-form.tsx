'use client';

import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Trash2 } from 'lucide-react';
import { removeAccount } from '@/lib/accounts/actions';
import { Button } from '@/components/ui/button';

function ConfirmButton() {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant="destructive"
      size="sm"
      disabled={pending}
      className="flex-1"
    >
      {pending ? 'Removing…' : 'Yes, remove'}
    </Button>
  );
}

export function RemoveAccountForm({ accountId }: { accountId: string }) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-destructive transition hover:opacity-80"
      >
        <Trash2 className="size-4" strokeWidth={2} />
        Remove account
      </button>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4">
      <p className="text-[13px] leading-relaxed text-foreground">
        Remove this account? If it has no transactions it&apos;s deleted. If it
        has history, it&apos;s archived (hidden everywhere, but its transactions
        are kept).
      </p>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setConfirming(false)}
          className="flex-1"
        >
          Cancel
        </Button>
        <form action={removeAccount} className="flex-1">
          <input type="hidden" name="accountId" value={accountId} />
          <ConfirmButton />
        </form>
      </div>
    </div>
  );
}
