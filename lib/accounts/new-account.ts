/**
 * Creating a financial account — shared by onboarding and the Accounts tab.
 *
 * Both screens ask for the same three things and both have to apply the same
 * credit-card sign rule. They were separate copies, which is exactly the sort
 * of split where the two drift and an account added during onboarding ends up
 * stored differently from the same account added later.
 */
import { z } from 'zod';
import { signedMoney } from '@/lib/validation';

export const ACCOUNT_TYPES = ['checking', 'savings', 'credit', 'cash', 'investment'] as const;

export const NEW_ACCOUNT_FIELDS = {
  name: z.string().trim().min(1, 'Name is required').max(50),
  type: z.enum(ACCOUNT_TYPES),
  balance: signedMoney('1250.50'),
};

export type NewAccountInput = { type: (typeof ACCOUNT_TYPES)[number]; balance: number };

/**
 * The balance to store for a newly created account.
 *
 * A credit card is always stored negative — it is debt. The user types what
 * they *owe* as a positive number, because "-1250" is not how anyone thinks
 * about a card, so the sign is forced here instead of trusting the input. Net
 * worth then sums balances with no special cases.
 */
export function openingBalanceMinor(input: NewAccountInput): number {
  return input.type === 'credit' ? -Math.abs(input.balance) : input.balance;
}
