'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { deleteMyAccount } from '@/lib/user/actions';

export function DeleteAccountForm() {
  const [confirmText, setConfirmText] = useState('');
  const armed = confirmText === 'DELETE';

  return (
    <form action={deleteMyAccount} className="space-y-3">
      <Label htmlFor="confirm-delete" className="text-sm">
        Type <strong>DELETE</strong> to permanently remove your account and
        every transaction, account and category you&apos;ve created. This
        can&apos;t be undone.
      </Label>
      <Input
        id="confirm-delete"
        value={confirmText}
        onChange={(e) => setConfirmText(e.target.value)}
        placeholder="DELETE"
        autoComplete="off"
      />
      <Button
        type="submit"
        variant="destructive"
        className="w-full"
        disabled={!armed}
      >
        Delete my account
      </Button>
    </form>
  );
}
