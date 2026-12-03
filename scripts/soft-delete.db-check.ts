/**
 * End-to-end check that deleting a transaction archives it and that restoring
 * puts back both the row and its balance effect, against the DEV branch.
 *
 * Written as the pre-ship bug hunt that was skipped on 2026-08-04. The two
 * failure modes that matter:
 *   1. An archived row leaking back into live queries — it must be invisible to
 *      the budget maths and the transactions list while it sits in the archive.
 *   2. The balance being wrong after a round trip. Delete reverses the balance
 *      effect; restore has to re-apply it exactly once, or the account is out
 *      by the transaction amount in one direction or the other.
 *
 * Opt-in only — `npm test` never runs it:
 *   npx vitest run --config scripts/vitest.db-check.config.ts
 */
import { config } from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

config({ path: '.env.local' });

const HOST = (process.env.DATABASE_URL ?? '').match(/@([^/]*)/)?.[1] ?? '';
if (!HOST.includes(process.env.DEV_DB_HOST || '(DEV_DB_HOST not set)')) {
  throw new Error(`Refusing to run — expected the Neon dev branch, got "${HOST}"`);
}

const { db } = await import('@/lib/db/client');
const { categories, categoryGroups, financialAccounts, transactions, users } = await import(
  '@/lib/db/schema'
);
const { archiveTransaction, listDeletedTransactions, restoreTransaction } = await import(
  '@/lib/transactions/soft-delete'
);
const { applyBalanceEffect } = await import('@/lib/transactions/balance');
const { getBudgetSnapshot } = await import('@/lib/budget/queries');
const { getTransactions } = await import('@/lib/transactions/queries');

const MONTH = new Date(Date.UTC(2026, 7, 10));
const START_BALANCE = 100000; // £1,000
const SPEND = 2500; // £25

let userId = '';
let accountId = '';
let categoryId = '';
let txnId = '';

async function balance(): Promise<number> {
  const [a] = await db
    .select({ balanceMinor: financialAccounts.balanceMinor })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, accountId))
    .limit(1);
  return a!.balanceMinor;
}

/** Delete exactly as the app does: reverse the balance, then archive. */
async function deleteIt(id: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(transactions).where(eq(transactions.id, id)).limit(1);
    await applyBalanceEffect(
      tx,
      {
        type: row!.type,
        accountId: row!.accountId,
        transferAccountId: row!.transferAccountId,
        amountMinor: row!.amountMinor,
      },
      -1,
    );
    await archiveTransaction(tx, userId, row!, 'manual');
  });
}

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({
      email: `soft-delete-check-${Date.now()}@example.invalid`,
      investPercent: 0,
      givePercent: 0,
      selfInvestPercent: 0,
    })
    .returning({ id: users.id });
  userId = u!.id;

  const [acct] = await db
    .insert(financialAccounts)
    .values({ userId, name: 'Current', type: 'checking' as const, balanceMinor: START_BALANCE })
    .returning({ id: financialAccounts.id });
  accountId = acct!.id;
  await db.update(users).set({ mainAccountId: accountId }).where(eq(users.id, userId));

  const [grp] = await db
    .insert(categoryGroups)
    .values({ userId, name: 'Everything' })
    .returning({ id: categoryGroups.id });
  const [cat] = await db
    .insert(categories)
    .values({ userId, groupId: grp!.id, name: 'Bills', defaultAmountMinor: 50000 })
    .returning({ id: categories.id });
  categoryId = cat!.id;

  const [txn] = await db
    .insert(transactions)
    .values({
      userId,
      type: 'spend' as const,
      accountId,
      categoryId,
      amountMinor: SPEND,
      date: '2026-08-10',
      payee: 'Corner shop',
    })
    .returning({ id: transactions.id });
  txnId = txn!.id;
  await db
    .update(financialAccounts)
    .set({ balanceMinor: START_BALANCE - SPEND })
    .where(eq(financialAccounts.id, accountId));
});

afterAll(async () => {
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

describe('soft delete + restore (dev DB)', () => {
  it('deleting archives the row rather than destroying it', async () => {
    await deleteIt(txnId);

    const archived = await listDeletedTransactions(userId);
    expect(archived).toHaveLength(1);
    expect(archived[0]!.transactionId).toBe(txnId);
    expect(archived[0]!.amountMinor).toBe(SPEND);
    expect(archived[0]!.payee).toBe('Corner shop');
    // The balance is restored by the delete, as it always was.
    expect(await balance()).toBe(START_BALANCE);
  });

  it('an archived row is invisible to every live read', async () => {
    // This is the property an archive table buys over a `deleted_at` flag: no
    // query has to remember to exclude it, so none of them can forget.
    const rows = await getTransactions(userId, {});
    expect(rows.find((r) => r.id === txnId)).toBeUndefined();

    const snapshot = await getBudgetSnapshot(userId, MONTH, MONTH);
    const bills = snapshot.groups.flatMap((g) => g.rows).find((r) => r.name === 'Bills')!;
    expect(bills.spentMinor).toBe(0);
  });

  it('restoring puts back the row, its id, and its balance effect exactly once', async () => {
    const archived = await listDeletedTransactions(userId);
    await restoreTransaction(userId, archived[0]!.id);

    const rows = await getTransactions(userId, {});
    const back = rows.find((r) => r.id === txnId);
    // Same id, so anything still pointing at it lines up again.
    expect(back).toBeDefined();
    expect(back!.amountMinor).toBe(SPEND);
    expect(await balance()).toBe(START_BALANCE - SPEND);

    // And it leaves the archive, so it can't be restored twice.
    expect(await listDeletedTransactions(userId)).toHaveLength(0);

    const snapshot = await getBudgetSnapshot(userId, MONTH, MONTH);
    const bills = snapshot.groups.flatMap((g) => g.rows).find((r) => r.name === 'Bills')!;
    expect(bills.spentMinor).toBe(SPEND);
  });

  it('restoring twice cannot double-apply the balance', async () => {
    await deleteIt(txnId);
    const archived = await listDeletedTransactions(userId);
    const archiveId = archived[0]!.id;

    await restoreTransaction(userId, archiveId);
    const afterFirst = await balance();

    // Second attempt on the same archive id — a double tap, or two tabs.
    await restoreTransaction(userId, archiveId).catch(() => {});
    expect(await balance()).toBe(afterFirst);
  });

  it("will not restore another user's deleted transaction", async () => {
    await deleteIt(txnId);
    const archiveId = (await listDeletedTransactions(userId))[0]!.id;

    const [other] = await db
      .insert(users)
      .values({ email: `soft-delete-other-${Date.now()}@example.invalid` })
      .returning({ id: users.id });

    await expect(restoreTransaction(other!.id, archiveId)).rejects.toThrow();
    expect(await listDeletedTransactions(userId)).toHaveLength(1);

    await db.delete(users).where(eq(users.id, other!.id));
  });
});
