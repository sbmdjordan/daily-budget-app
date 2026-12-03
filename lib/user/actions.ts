'use server';

import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { signOut } from '@/auth';
import { requireUserId } from '@/lib/auth/session';
import { revalidateMoney } from '@/lib/revalidate';
import { db } from '@/lib/db/client';
import {
  budgetOverrides,
  categories,
  categoryGroups,
  financialAccounts,
  transactions,
  deletedTransactions,
  users,
  verificationTokens,
} from '@/lib/db/schema';

/**
 * Reset the signed-in user's app data — financial accounts, categories,
 * transactions, budgets. User row + auth state survive, so they stay
 * signed in and are dropped back into onboarding.
 */
export async function resetMyData() {
  const userId = await requireUserId();

  await db.transaction(async (tx) => {
    // Deliberately a hard delete, and the archive goes with it. "Reset my data"
    // is an explicit, confirmed wipe that also removes the accounts and
    // categories those transactions point at, so keeping them archived would
    // preserve rows that could never be restored anywhere.
    await tx.delete(transactions).where(eq(transactions.userId, userId));
    await tx.delete(deletedTransactions).where(eq(deletedTransactions.userId, userId));
    await tx.delete(budgetOverrides).where(eq(budgetOverrides.userId, userId));
    await tx.delete(categories).where(eq(categories.userId, userId));
    await tx.delete(categoryGroups).where(eq(categoryGroups.userId, userId));
    await tx.delete(financialAccounts).where(eq(financialAccounts.userId, userId));

    // Also reset paycheck-bucket settings + last payday — a "fresh start"
    // should clear planning state too, not just transactions.
    await tx
      .update(users)
      .set({
        investPercent: 10,
        givePercent: 10,
        selfInvestPercent: 10,
        hasCcDebt: false,
        debtPercent: 20,
        selfEmployed: false,
        taxPercent: 0,
        baselinePayMinor: null,
        lastPaydayAmountMinor: null,
        lastPaydayAt: null,
      })
      .where(eq(users.id, userId));
  });

  revalidateMoney('/settings');
  redirect('/onboarding/accounts');
}

/**
 * Permanently delete the signed-in user's account and all associated data.
 * ON DELETE CASCADE on user_id FKs handles app data; verification_tokens
 * aren't FK'd so we wipe them manually by email. Then sign out.
 */
export async function deleteMyAccount() {
  const userId = await requireUserId();

  await db.transaction(async (tx) => {
    const [user] = await tx
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!user) return;

    // verification_tokens are keyed by (identifier, token) — no user_id FK.
    await tx.delete(verificationTokens).where(eq(verificationTokens.identifier, user.email));

    // Delete the user — cascade removes financial_accounts, categories,
    // category_groups, budget_overrides, transactions, auth_accounts,
    // auth_sessions.
    await tx.delete(users).where(eq(users.id, userId));
  });

  await signOut({ redirectTo: '/sign-in' });
}
