'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SubmitButton } from '@/components/ui/submit-button';
import { createFirstAccount } from './actions';

type AccountType = 'checking' | 'savings' | 'credit' | 'cash' | 'investment';

export function FirstAccountForm() {
  const [type, setType] = useState<AccountType>('checking');
  const isCredit = type === 'credit';

  return (
    <form action={createFirstAccount} className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="name">Account name</Label>
        <Input
          id="name"
          name="name"
          required
          placeholder="e.g. Monzo current"
          autoComplete="off"
          maxLength={50}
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
          placeholder={isCredit ? '1500.00' : '1250.00'}
          pattern="^-?\d+(\.\d{1,2})?$"
          className="h-11 font-mono text-[15px]"
        />
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          {isCredit
            ? 'How much you owe right now. Enter a positive number.'
            : "Whatever's in there right now. Negative is fine."}
        </p>
      </div>

      <SubmitButton size="lg" className="h-12 w-full rounded-xl" pendingText="Saving…">
        Continue
      </SubmitButton>
    </form>
  );
}
