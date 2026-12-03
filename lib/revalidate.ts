/**
 * Cache invalidation after a write.
 *
 * Every screen in this app is a view of the same numbers: a spend logged on the
 * Transactions tab moves an account balance, a category envelope, and the Play
 * money total. So an action that touches money refreshes all of them rather
 * than trying to work out which ones it happened to affect — the failure mode
 * of getting that wrong is a stale figure on a budgeting app, which is worse
 * than a redundant refetch.
 *
 * Before this, the same four `revalidatePath` calls appeared thirty-one times
 * in one file, and the differences between copies were accidents rather than
 * decisions.
 */
import { revalidatePath } from 'next/cache';

/** Every screen that displays a balance, a budget, or a transaction. */
const MONEY_PATHS = ['/budget', '/budget/payday', '/transactions', '/accounts'] as const;

/**
 * Refresh everywhere money is shown, plus any extra paths the caller owns
 * (a settings screen that displays what it just saved, say).
 */
export function revalidateMoney(...also: string[]): void {
  for (const path of MONEY_PATHS) revalidatePath(path);
  for (const path of also) revalidatePath(path);
}
