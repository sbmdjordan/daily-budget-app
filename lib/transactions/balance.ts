import { eq, sql } from 'drizzle-orm';
import { type Tx } from '@/lib/db/client';
import { financialAccounts } from '@/lib/db/schema';

export type BalanceEffect = {
  type: 'spend' | 'income' | 'transfer' | 'adjustment';
  accountId: string;
  transferAccountId: string | null;
  amountMinor: number;
};

/**
 * Apply or reverse a transaction's balance side-effects.
 *   sign = +1 → apply (as if creating)
 *   sign = -1 → reverse (as if deleting)
 *
 * Adjustment amount is a signed delta; the formula `+ sign * amount` works for
 * it the same way it works for income. This is the single source of truth for
 * how a transaction moves money — used by both manual entry and payday flows.
 */
export async function applyBalanceEffect(tx: Tx, row: BalanceEffect, sign: 1 | -1) {
  const amt = sign * row.amountMinor;
  if (row.type === 'spend') {
    await tx
      .update(financialAccounts)
      .set({ balanceMinor: sql`${financialAccounts.balanceMinor} - ${amt}` })
      .where(eq(financialAccounts.id, row.accountId));
  } else if (row.type === 'income') {
    await tx
      .update(financialAccounts)
      .set({ balanceMinor: sql`${financialAccounts.balanceMinor} + ${amt}` })
      .where(eq(financialAccounts.id, row.accountId));
  } else if (row.type === 'transfer' && row.transferAccountId) {
    await tx
      .update(financialAccounts)
      .set({ balanceMinor: sql`${financialAccounts.balanceMinor} - ${amt}` })
      .where(eq(financialAccounts.id, row.accountId));
    await tx
      .update(financialAccounts)
      .set({ balanceMinor: sql`${financialAccounts.balanceMinor} + ${amt}` })
      .where(eq(financialAccounts.id, row.transferAccountId));
  } else if (row.type === 'adjustment') {
    await tx
      .update(financialAccounts)
      .set({ balanceMinor: sql`${financialAccounts.balanceMinor} + ${amt}` })
      .where(eq(financialAccounts.id, row.accountId));
  }
}
