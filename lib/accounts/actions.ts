'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { and, eq, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { financialAccounts, transactions } from '@/lib/db/schema';
import { todayYmd } from '@/lib/date';
import { getUserTimezone } from '@/lib/user/timezone';
import { revalidateMoney } from '@/lib/revalidate';
import { parse, signedMoney, uuid } from '@/lib/validation';
import { NEW_ACCOUNT_FIELDS, openingBalanceMinor } from './new-account';

const RemoveAccount = z.object({ accountId: uuid() });

const Reorder = z.object({ ids: z.array(uuid()).min(1) });

export async function reorderAccounts(ids: string[]) {
  const userId = await requireUserId();
  const parsed = parse(Reorder, { ids });

  await db.transaction(async (tx) => {
    for (let i = 0; i < parsed.ids.length; i++) {
      await tx
        .update(financialAccounts)
        .set({ sortOrder: i })
        .where(and(eq(financialAccounts.id, parsed.ids[i]!), eq(financialAccounts.userId, userId)));
    }
  });

  revalidatePath('/accounts');
}

const NetWorthInclusion = z.object({
  accountId: uuid(),
  excluded: z.boolean(),
});

export async function setAccountNetWorthInclusion(accountId: string, excluded: boolean) {
  const userId = await requireUserId();
  const parsed = parse(NetWorthInclusion, { accountId, excluded });

  await db
    .update(financialAccounts)
    .set({ excludeFromNetWorth: parsed.excluded })
    .where(and(eq(financialAccounts.id, parsed.accountId), eq(financialAccounts.userId, userId)));

  revalidatePath('/accounts');
  revalidatePath(`/accounts/${accountId}`);
}

const Rename = z.object({ accountId: uuid(), name: NEW_ACCOUNT_FIELDS.name });

/**
 * Rename an account. The name is the only thing touched — balance, history and
 * every link to the account are by id, so nothing else can move.
 */
export async function renameAccount(formData: FormData) {
  const userId = await requireUserId();
  const { accountId, name } = parse(Rename, {
    accountId: formData.get('accountId'),
    name: formData.get('name'),
  });

  const updated = await db
    .update(financialAccounts)
    .set({ name })
    .where(and(eq(financialAccounts.id, accountId), eq(financialAccounts.userId, userId)))
    .returning({ id: financialAccounts.id });
  if (updated.length === 0) throw new Error('Account not found.');

  // The name shows on the payday screen, transactions and settings as well.
  revalidateMoney('/accounts', `/accounts/${accountId}`);
}

const NewAccount = z.object(NEW_ACCOUNT_FIELDS);

const Adjustment = z.object({
  accountId: uuid(),
  newBalance: signedMoney('1250.50'),
});

export async function createAccount(formData: FormData) {
  const userId = await requireUserId();
  const data = parse(NewAccount, {
    name: formData.get('name'),
    type: formData.get('type'),
    balance: formData.get('balance'),
  });

  await db.insert(financialAccounts).values({
    userId,
    name: data.name,
    type: data.type,
    balanceMinor: openingBalanceMinor(data),
  });

  revalidatePath('/accounts');
  redirect('/accounts');
}

/**
 * Remove an account. If it has no transactions (neither as the account nor as
 * a transfer counterparty) it's deleted cleanly — the common "added it twice"
 * case. If it has history, we never delete (that would orphan/lose real
 * transactions) — we archive it instead: hidden from lists + net worth, all
 * data preserved. Data-safety: removal can never destroy transaction history.
 */
export async function removeAccount(formData: FormData) {
  const userId = await requireUserId();

  const { accountId } = parse(RemoveAccount, { accountId: formData.get('accountId') });

  await db.transaction(async (tx) => {
    const [acct] = await tx
      .select({ id: financialAccounts.id })
      .from(financialAccounts)
      .where(and(eq(financialAccounts.id, accountId), eq(financialAccounts.userId, userId)))
      .limit(1);
    if (!acct) throw new Error('Account not found.');

    const [{ count }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          or(
            eq(transactions.accountId, accountId),
            eq(transactions.transferAccountId, accountId),
            // A spend this account covered still points at it (FK is RESTRICT),
            // so deleting would fail at the database. Archive instead.
            eq(transactions.coveredFromAccountId, accountId),
          ),
        ),
      );

    if (count === 0) {
      await tx
        .delete(financialAccounts)
        .where(and(eq(financialAccounts.id, accountId), eq(financialAccounts.userId, userId)));
    } else {
      await tx
        .update(financialAccounts)
        .set({ archived: true })
        .where(and(eq(financialAccounts.id, accountId), eq(financialAccounts.userId, userId)));
    }
  });

  revalidatePath('/accounts');
  redirect('/accounts');
}

/**
 * Set an account to what it is really worth right now.
 *
 * Takes the *correct* figure rather than a delta, works out the difference and
 * records it as an `adjustment` — excluded from all spending, income and budget
 * maths, so correcting a pot balance never looks like a month's spending.
 */
export async function adjustAccountBalance(formData: FormData) {
  const userId = await requireUserId();
  const { accountId, newBalance } = parse(Adjustment, {
    accountId: formData.get('accountId'),
    newBalance: formData.get('newBalance'),
  });
  const today = todayYmd(await getUserTimezone(userId));

  await db.transaction(async (tx) => {
    const [acct] = await tx
      .select({ id: financialAccounts.id, balanceMinor: financialAccounts.balanceMinor })
      .from(financialAccounts)
      .where(and(eq(financialAccounts.id, accountId), eq(financialAccounts.userId, userId)))
      .limit(1);
    if (!acct) throw new Error('Account not found.');

    const delta = newBalance - acct.balanceMinor;
    if (delta === 0) return; // No-op

    await tx.insert(transactions).values({
      userId,
      type: 'adjustment',
      accountId,
      amountMinor: delta,
      date: today,
      note: 'Balance adjustment',
    });

    await tx
      .update(financialAccounts)
      .set({ balanceMinor: sql`${financialAccounts.balanceMinor} + ${delta}` })
      .where(eq(financialAccounts.id, accountId));
  });

  // An adjustment moves a balance, so it lands on the Budget tab too — Play
  // money is measured from the main account's balance.
  revalidateMoney(`/accounts/${accountId}`);
}
