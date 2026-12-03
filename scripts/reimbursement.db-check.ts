/**
 * End-to-end check for a payday that carries an expense reimbursement, against
 * the DEV branch.
 *
 * The arithmetic of `splitBase` is covered in payday.test.ts. What this proves
 * is the *wiring*, which is where money bugs in this app actually live:
 *
 *   1. The percentage buckets are calculated on the pay, not on the deposit.
 *   2. Play money holds the reimbursement back while it waits to go out.
 *   3. Paying it off drops Play by NOTHING — the balance falls and the held-back
 *      term falls together. Subtracting both would be the double-count, and it
 *      is the failure this file exists to catch.
 *
 * Example: a £2,500.00 deposit made of £2,300.00 of pay and £200.00 of
 * expenses reimbursed onto the credit card that paid for them.
 *
 * Opt-in only — `npm test` never runs it:
 *   npx vitest run --config scripts/vitest.db-check.config.ts
 */
import { config } from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';

config({ path: '.env.local' });

const HOST = (process.env.DATABASE_URL ?? '').match(/@([^/]*)/)?.[1] ?? '';
if (!HOST.includes(process.env.DEV_DB_HOST || '(DEV_DB_HOST not set)')) {
  throw new Error(`Refusing to run — expected the Neon dev branch, got "${HOST}"`);
}

const { db } = await import('@/lib/db/client');
const { categoryGroups, financialAccounts, transactions, users } = await import(
  '@/lib/db/schema'
);
const { getBudgetSnapshot, getPaydaySplit } = await import(
  '@/lib/budget/queries'
);

const MONTH = new Date(Date.UTC(2026, 8, 10)); // 10 September 2026

const GROSS = 250000; // £2,500.00 landed in the bank
const REIMBURSEMENT = 20000; // £200.00 of it was never income
const PAY = 230000; // £2,300.00 of actual pay

let userId = '';
let currentId = '';
let cardId = '';

async function play() {
  const s = await getBudgetSnapshot(userId, MONTH, MONTH);
  return s.play;
}

async function nudgeBalance(accountId: string, deltaMinor: number) {
  await db
    .update(financialAccounts)
    .set({ balanceMinor: sql`${financialAccounts.balanceMinor} + ${deltaMinor}` })
    .where(eq(financialAccounts.id, accountId));
}

async function setReimbursementState(
  amountMinor: number,
  transfers: Record<string, string> = {},
) {
  await db
    .update(users)
    .set({
      paydayState: {
        incomeTxnId: null,
        overrides: {},
        transfers,
        reimbursementMinor: amountMinor,
      },
    })
    .where(eq(users.id, userId));
}

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({
      email: `reimbursement-check-${Date.now()}@example.invalid`,
      investPercent: 10,
      givePercent: 10,
      selfInvestPercent: 10,
      lastPaydayAmountMinor: GROSS,
      lastPaydayAt: new Date(Date.UTC(2026, 8, 1)),
    })
    .returning({ id: users.id });
  userId = u!.id;

  const accts = await db
    .insert(financialAccounts)
    .values([
      { userId, name: 'Current', type: 'checking' as const, balanceMinor: GROSS },
      { userId, name: 'Credit card', type: 'credit' as const, balanceMinor: 0 },
    ])
    .returning({ id: financialAccounts.id, name: financialAccounts.name });
  currentId = accts.find((a) => a.name === 'Current')!.id;
  cardId = accts.find((a) => a.name === 'Credit card')!.id;

  await db.update(users).set({ mainAccountId: currentId }).where(eq(users.id, userId));

  // No categories: no bills reserved, so Play is purely balance − allocations.
  await db.insert(categoryGroups).values({ userId, name: 'Everything' });
});

afterAll(async () => {
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

describe('A payday carrying an expense reimbursement (dev DB)', () => {
  it('splits the pay, not the deposit', async () => {
    await setReimbursementState(REIMBURSEMENT);
    const split = await getPaydaySplit(userId, MONTH);

    // The hero still shows what actually landed — it has to match the bank.
    expect(split.payMinor).toBe(GROSS);
    // But the percentages run on what was earned.
    expect(split.splitBaseMinor).toBe(PAY);
    expect(split.reimbursementMinor).toBe(REIMBURSEMENT);
    expect(split.resolved.investMinor).toBe(23000); // 10% of £2,300.00
    expect(split.resolved.giveMinor).toBe(23000);
    expect(split.resolved.selfInvestMinor).toBe(23000);
  });

  it('over-allocates by exactly the reimbursement share without the fix', async () => {
    // Same user, reimbursement cleared: this is the old behaviour, and the gap
    // between the two is the money that was being wrongly committed.
    await setReimbursementState(0);
    const wrong = await getPaydaySplit(userId, MONTH);
    expect(wrong.splitBaseMinor).toBe(GROSS);
    expect(wrong.resolved.investMinor).toBe(25000); // 10% of the whole deposit

    await setReimbursementState(REIMBURSEMENT);
    const right = await getPaydaySplit(userId, MONTH);
    expect(wrong.resolved.investMinor - right.resolved.investMinor).toBe(2000);
  });

  it('holds the reimbursement back from Play while it waits to go out', async () => {
    await setReimbursementState(REIMBURSEMENT);
    const p = await play();

    expect(p.spendableBalanceMinor).toBe(GROSS);
    expect(p.reimbursementMinor).toBe(REIMBURSEMENT);
    // Three 10% buckets on £2,300.00, plus the reimbursement, all still sitting
    // in the current account.
    expect(p.untransferredAllocationsMinor).toBe(23000 * 3 + REIMBURSEMENT);
    expect(p.leftMinor).toBe(GROSS - 23000 * 3 - REIMBURSEMENT);
  });

  it('THE DOUBLE-COUNT: paying the card off changes Play by nothing', async () => {
    await setReimbursementState(REIMBURSEMENT);
    const before = (await play()).leftMinor;

    // The real payment: £200.00 leaves the current account for the card, and
    // the payday state records the reimbursement as settled.
    const [txn] = await db
      .insert(transactions)
      .values({
        userId,
        type: 'transfer' as const,
        accountId: currentId,
        transferAccountId: cardId,
        amountMinor: REIMBURSEMENT,
        date: '2026-09-10',
        note: 'Reimbursement — payday',
      })
      .returning({ id: transactions.id });
    await nudgeBalance(currentId, -REIMBURSEMENT);
    await nudgeBalance(cardId, REIMBURSEMENT);
    await setReimbursementState(REIMBURSEMENT, { reimbursement: txn!.id });

    const after = await play();
    // The balance fell by £200.00 and the held-back term fell by £200.00. If
    // Play subtracted both, or neither, this is where it would show.
    expect(after.spendableBalanceMinor).toBe(GROSS - REIMBURSEMENT);
    expect(after.untransferredAllocationsMinor).toBe(23000 * 3);
    expect(after.leftMinor).toBe(before);
  });

  it('a payday with no reimbursement is completely unaffected', async () => {
    // The overwhelming majority of paydays. Absent field, not zero — this is
    // what every payday state written before the feature existed looks like.
    await db
      .update(users)
      .set({ paydayState: { incomeTxnId: null, overrides: {}, transfers: {} } })
      .where(eq(users.id, userId));

    const split = await getPaydaySplit(userId, MONTH);
    expect(split.splitBaseMinor).toBe(GROSS);
    expect(split.reimbursementMinor).toBe(0);

    const p = await play();
    expect(p.reimbursementMinor).toBe(0);
    expect(p.untransferredAllocationsMinor).toBe(25000 * 3);
  });

  it('a reimbursement bigger than the pay floors the base at zero', async () => {
    // Nonsense input the action refuses, checked here anyway: the read path
    // must never hand negative percentages to the split.
    await setReimbursementState(GROSS + 50000);
    const split = await getPaydaySplit(userId, MONTH);
    expect(split.splitBaseMinor).toBe(0);
    expect(split.resolved.investMinor).toBe(0);
    // Play holds back only what was really there, never more than the deposit.
    expect(split.reimbursementMinor).toBe(GROSS);
  });
});
