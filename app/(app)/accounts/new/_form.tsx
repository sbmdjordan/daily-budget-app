'use client';

import { useState } from 'react';
import Link from 'next/link';
import { createAccount } from '@/lib/accounts/actions';
import { buttonVariants } from '@/components/ui/button';
import { SubmitButton } from '@/components/ui/submit-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

type AccountType = 'checking' | 'savings' | 'credit' | 'cash' | 'investment';

export function NewAccountForm() {
  const [type, setType] = useState<AccountType>('checking');
  const isCredit = type === 'credit';

  return (
    <form action={createAccount} className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="name">Account name</Label>
        <Input
          id="name"
          name="name"
          required
          placeholder="e.g. Savings, Vanguard ISA, Cash"
          autoComplete="off"
          maxLength={50}
          autoFocus
          className="h-11 text-[15px]"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="type">Type</Label>
        <select
          id="type"
          name="type"
          required
          value={type}
          onChange={(e) => setType(e.target.value as AccountType)}
          className="h-11 w-full rounded-xl border border-input bg-surface px-3.5 text-[15px] shadow-sm transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
        >
          <option value="checking">Checking / Current</option>
          <option value="savings">Savings</option>
          <option value="credit">Credit card</option>
          <option value="cash">Cash</option>
          <option value="investment">Investment</option>
        </select>
      </div>

      <div className="space-y-2">
        <Label htmlFor="balance">
          {isCredit ? 'Amount owed (£)' : 'Current balance (£)'}
        </Label>
        <Input
          id="balance"
          name="balance"
          type="text"
          inputMode="decimal"
          required
          placeholder={isCredit ? '1500.00' : '0.00'}
          pattern="^-?\d+(\.\d{1,2})?$"
          className="h-11 font-mono text-[15px]"
        />
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          {isCredit
            ? 'How much you owe right now. Enter a positive number.'
            : "Whatever's in there right now."}
        </p>
      </div>

      <div className="flex gap-3 pt-2">
        <Link
          href="/accounts"
          className={cn(
            buttonVariants({ variant: 'outline', size: 'lg' }),
            'h-11 flex-1 rounded-xl',
          )}
        >
          Cancel
        </Link>
        <SubmitButton size="lg" className="h-11 flex-1 rounded-xl" pendingText="Saving…">
          Save
        </SubmitButton>
      </div>
    </form>
  );
}
