/**
 * End-to-end check that adopting a synced income as payday is non-destructive,
 * against the DEV branch.
 *
 * The case this exists for: since bank sync, the salary lands in the app by
 * itself as an `income` row. "I've been paid" used to *create* a second income
 * row for the same money, doubling the account balance. Adopting fixes that —
 * but introduces a sharper risk in the other direction, because the payday's
 * reversal path deletes the row it points at. Pointed at a Monzo row, that
 * would destroy a real bank transaction and take a full salary out of the
 * balance with it.
 *
 * So the assertions that matter here are the *absences*: no balance change on
 * adopt, and the synced row still present after every reversal path.
 *
 * Opt-in only — `npm test` never runs it:
 *   npx vitest run --config scripts/vitest.db-check.config.ts
 *
 * Creates a throwaway user and deletes it at the end (FK cascade), so it never
 * touches existing rows. Refuses to run against anything but the dev branch.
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
const { financialAccounts, transactions, users } = await import('@/lib/db/schema');
const { getPaydayCandidates, getPaydaySplit } = await import('@/lib/budget/queries');
const { adoptPaydayForUser, dismissPaydayCandidateForUser, reverseCurrentPayday } =
  await import('@/lib/budget/payday-mutations');
const { getBudgetSnapshot } = await import('@/lib/budget/queries');

const PAY = 250000; // £2,500
const PAY_DATE = '2026-08-04';

let userId = '';
let accountId = '';

/** Insert an income exactly as Monzo sync would, balance effect included. */
async function syncedIncome(amountMinor: number, date: string, payee: string) {
  const [row] = await db
    .insert(transactions)
    .values({
      userId,
      type: 'income' as const,
      accountId,
      amountMinor,
      date,
      payee,
      source: 'monzo' as const,
      externalId: `tx_${payee}_${date}_${amountMinor}`,
    })
    .returning({ id: transactions.id });
  await db
    .update(financialAccounts)
    .set({ balanceMinor: (await balance()) + amountMinor })
    .where(eq(financialAccounts.id, accountId));
  return row!.id;
}

async function balance(): Promise<number> {
  const [a] = await db
    .select({ balanceMinor: financialAccounts.balanceMinor })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, accountId))
    .limit(1);
  return a!.balanceMinor;
}

async function txnExists(id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.id, id))
    .limit(1);
  return Boolean(row);
}

/** The body of `clearLastPayday`, minus the auth + revalidation wrapper. */
async function clearPayday() {
  await db.transaction(async (tx) => {
    const [u] = await tx
      .select({ paydayState: users.paydayState })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    await reverseCurrentPayday(tx, userId, u?.paydayState ?? null);
    await tx
      .update(users)
      .set({ lastPaydayAmountMinor: null, lastPaydayAt: null, paydayState: null })
      .where(eq(users.id, userId));
  });
}

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({
      email: `payday-adopt-check-${Date.now()}@example.invalid`,
      investPercent: 0,
      givePercent: 0,
      selfInvestPercent: 0,
    })
    .returning({ id: users.id });
  userId = u!.id;

  const [acct] = await db
    .insert(financialAccounts)
    .values({ userId, name: 'Current', type: 'checking' as const, balanceMinor: 0 })
    .returning({ id: financialAccounts.id });
  accountId = acct!.id;
});

afterAll(async () => {
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

describe('adopting a synced income as payday (dev DB)', () => {
  it('THE BUG: adopting does not create a second income or move the balance', async () => {
    const payId = await syncedIncome(PAY, PAY_DATE, 'ACME LTD');
    const before = await balance();
    expect(before).toBe(PAY); // the sync already counted it

    await adoptPaydayForUser(userId, payId);

    // The old flow inserted its own income row here, taking the balance to
    // £5,000 for £2,500 of real money. Adopting must move nothing.
    expect(await balance()).toBe(PAY);
    const incomeRows = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.userId, userId));
    expect(incomeRows).toHaveLength(1);
  });

  it('anchors the cycle to the transaction, not to the moment it was confirmed', async () => {
    const split = await getPaydaySplit(userId);
    expect(split.hasPay).toBe(true);
    expect(split.payMinor).toBe(PAY);
    expect(split.mainAccountId).toBe(accountId);
    expect(split.incomeTxn?.adopted).toBe(true);
    expect(split.incomeTxn?.source).toBe('monzo');
    expect(split.incomeTxn?.date).toBe(PAY_DATE);

    // The Play window starts the day the money landed, even though the user
    // could confirm it days later.
    const snapshot = await getBudgetSnapshot(userId, new Date('2026-08-09'), new Date('2026-08-09'));
    expect(snapshot.play.cycleStartYmd).toBe(PAY_DATE);
  });

  it('DATA SAFETY: clearing the payday leaves the bank row and the balance alone', async () => {
    const split = await getPaydaySplit(userId);
    const payId = split.incomeTxn!.id;

    await clearPayday();

    expect(await txnExists(payId)).toBe(true);
    expect(await balance()).toBe(PAY);
    const after = await getPaydaySplit(userId);
    expect(after.hasPay).toBe(false);
    expect(after.incomeTxn).toBeNull();
  });

  it('DATA SAFETY: a new cycle never touches the previous cycle income or transfers', async () => {
    // The 2026-08-04 regression, reproduced: confirming August's pay used to run
    // the previous payday's reversal, deleting July's income row and every July
    // bucket transfer and pulling a month's salary out of the balances.
    await clearPayday();
    const julyPay = await syncedIncome(PAY, '2026-07-28', 'ACME JULY');
    await adoptPaydayForUser(userId, julyPay);

    // A bucket transfer belonging to that July payday — real money that moved.
    const [potAcct] = await db
      .insert(financialAccounts)
      .values({ userId, name: 'Investing pot', type: 'savings' as const, balanceMinor: 0 })
      .returning({ id: financialAccounts.id });
    const [julyTransfer] = await db
      .insert(transactions)
      .values({
        userId,
        type: 'transfer' as const,
        accountId,
        transferAccountId: potAcct!.id,
        amountMinor: 25000,
        date: '2026-07-28',
        note: 'Investing — payday',
      })
      .returning({ id: transactions.id });
    await db.transaction(async (tx) => {
      const [u] = await tx
        .select({ paydayState: users.paydayState })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      await tx
        .update(users)
        .set({ paydayState: { ...u!.paydayState!, transfers: { invest: julyTransfer!.id } } })
        .where(eq(users.id, userId));
    });

    const balanceBefore = await balance();

    // August arrives and gets confirmed.
    const augustPay = await syncedIncome(PAY, '2026-08-04', 'ACME AUGUST');
    await adoptPaydayForUser(userId, augustPay);

    // July's history survives untouched, and the only balance movement is
    // August's own pay landing.
    expect(await txnExists(julyPay)).toBe(true);
    expect(await txnExists(julyTransfer!.id)).toBe(true);
    expect(await balance()).toBe(balanceBefore + PAY);

    const split = await getPaydaySplit(userId);
    expect(split.incomeTxn?.id).toBe(augustPay);
    expect(split.incomeTxn?.date).toBe('2026-08-04');
  });

  it('still replaces cleanly when re-picking a transaction for the SAME day', async () => {
    // Correcting today's payday is what reversal is actually for, so the
    // superseded cycle's bucket transfers do still get undone.
    const split = await getPaydaySplit(userId);
    expect(split.incomeTxn?.date).toBe('2026-08-04');

    const alternative = await syncedIncome(PAY + 500, '2026-08-04', 'ACME CORRECTED');
    await adoptPaydayForUser(userId, alternative);

    const after = await getPaydaySplit(userId);
    expect(after.incomeTxn?.id).toBe(alternative);
    expect(after.payMinor).toBe(PAY + 500);
    // Both are Monzo rows, so neither is deleted either way.
    expect(await txnExists(alternative)).toBe(true);
  });

  it('DATA SAFETY: adopting a different row leaves the previously adopted one alone', async () => {
    const firstId = (await getPaydayCandidates(userId))[0]!.id;
    await adoptPaydayForUser(userId, firstId);
    const balanceBefore = await balance();

    const secondId = await syncedIncome(PAY + 10000, '2026-08-05', 'ACME BONUS');
    await adoptPaydayForUser(userId, secondId);

    // Re-anchoring must not tidy away the old bank row, and the only balance
    // movement is the new pay landing — the adopt itself moves nothing.
    expect(await txnExists(firstId)).toBe(true);
    expect(await txnExists(secondId)).toBe(true);
    expect(await balance()).toBe(balanceBefore + PAY + 10000);
    const split = await getPaydaySplit(userId);
    expect(split.payMinor).toBe(PAY + 10000);
  });

  it('still deletes an income row the payday flow created itself', async () => {
    // The pre-bank-sync behaviour, which must survive unchanged: a row this
    // flow owns is its own bookkeeping and reversal cleans it up.
    const [owned] = await db
      .insert(transactions)
      .values({
        userId,
        type: 'income' as const,
        accountId,
        amountMinor: 50000,
        date: '2026-08-06',
        note: 'Payday',
      })
      .returning({ id: transactions.id });
    const ownedId = owned!.id;
    const startBalance = await balance();
    await db
      .update(financialAccounts)
      .set({ balanceMinor: startBalance + 50000 })
      .where(eq(financialAccounts.id, accountId));

    await db.transaction(async (tx) => {
      await reverseCurrentPayday(tx, userId, {
        incomeTxnId: ownedId,
        incomeTxnAdopted: false,
        overrides: {},
        transfers: {},
      });
    });

    expect(await txnExists(ownedId)).toBe(false);
    expect(await balance()).toBe(startBalance);
  });

  it('refuses to adopt anything that is not income', async () => {
    const [spend] = await db
      .insert(transactions)
      .values({
        userId,
        type: 'spend' as const,
        accountId,
        amountMinor: 1000,
        date: '2026-08-06',
      })
      .returning({ id: transactions.id });
    await expect(adoptPaydayForUser(userId, spend!.id)).rejects.toThrow(/income/i);
  });
});

describe('which income gets offered as pay (dev DB)', () => {
  it('never offers the row the current payday is already anchored to', async () => {
    const split = await getPaydaySplit(userId);
    const ids = (await getPaydayCandidates(userId)).map((c) => c.id);
    expect(ids).not.toContain(split.incomeTxn!.id);
  });

  it('ignores incoming money too small to be pay', async () => {
    const refundId = await syncedIncome(1299, '2026-08-07', 'A REFUND');
    const ids = (await getPaydayCandidates(userId)).map((c) => c.id);
    expect(ids).not.toContain(refundId);
  });

  let dismissedId = '';

  it('offers a pay-sized credit, and stops once dismissed', async () => {
    dismissedId = await syncedIncome(PAY, '2026-08-08', 'ACME LTD');
    expect((await getPaydayCandidates(userId)).map((c) => c.id)).toContain(dismissedId);

    await dismissPaydayCandidateForUser(userId, dismissedId);
    expect((await getPaydayCandidates(userId)).map((c) => c.id)).not.toContain(dismissedId);
  });

  it('a dismissal only lasts the cycle it was made in', async () => {
    // Dismissals live on `paydayState`, which is replaced wholesale at the next
    // payday — so the same payee next month is offered again rather than being
    // silently suppressed forever.
    await clearPayday();
    expect((await getPaydayCandidates(userId)).map((c) => c.id)).toContain(dismissedId);
  });
});
