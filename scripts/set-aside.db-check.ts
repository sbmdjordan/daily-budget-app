/**
 * End-to-end check for the pay-rise "set aside", against the DEV branch.
 *
 * The arithmetic of `setAsideAboveBaseline` is in payday.test.ts. This proves
 * the wiring:
 *
 *   1. Percentages run on the baseline (the old pay), not the new pay.
 *   2. The excess is held out of Play money while it sits in the account.
 *   3. Moving it to a pot drops Play by NOTHING (balance and held-back term fall
 *      together — subtracting both is the double-count).
 *   4. With no baseline, or pay at/below it, nothing changes.
 *   5. It stacks correctly with a reimbursement in the same deposit.
 *
 * Modelled on the pay rise: baseline £2,500.00, new pay £2,800.00.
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
const { categoryGroups, financialAccounts, transactions, users } = await import(
  '@/lib/db/schema'
);
const { getBudgetSnapshot, getPaydaySplit } = await import('@/lib/budget/queries');

const MONTH = new Date(Date.UTC(2026, 10, 10)); // 10 November 2026

const BASELINE = 250000; // £2,500.00
const PAY = 280000; // £2,800.00
const ASIDE = PAY - BASELINE; // £300.00
const TEN_PCT = 25000; // 10% of the baseline

let userId = '';
let currentId = '';
let potId = '';

async function play() {
  return (await getBudgetSnapshot(userId, MONTH, MONTH)).play;
}

async function setUser(values: {
  baseline: number | null;
  gross?: number;
  transfers?: Record<string, string>;
  reimbursement?: number;
}) {
  await db
    .update(users)
    .set({
      baselinePayMinor: values.baseline,
      lastPaydayAmountMinor: values.gross ?? PAY,
      paydayState: {
        incomeTxnId: null,
        overrides: {},
        transfers: values.transfers ?? {},
        ...(values.reimbursement ? { reimbursementMinor: values.reimbursement } : {}),
      },
    })
    .where(eq(users.id, userId));
}

async function setBalance(accountId: string, balanceMinor: number) {
  await db
    .update(financialAccounts)
    .set({ balanceMinor })
    .where(eq(financialAccounts.id, accountId));
}

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({
      email: `set-aside-check-${Date.now()}@example.invalid`,
      investPercent: 10,
      givePercent: 10,
      selfInvestPercent: 10,
      lastPaydayAmountMinor: PAY,
      lastPaydayAt: new Date(Date.UTC(2026, 10, 1)),
    })
    .returning({ id: users.id });
  userId = u!.id;

  const accts = await db
    .insert(financialAccounts)
    .values([
      { userId, name: 'Current', type: 'checking' as const, balanceMinor: PAY },
      { userId, name: 'Rise pot', type: 'savings' as const, balanceMinor: 0 },
    ])
    .returning({ id: financialAccounts.id, name: financialAccounts.name });
  currentId = accts.find((a) => a.name === 'Current')!.id;
  potId = accts.find((a) => a.name === 'Rise pot')!.id;

  await db.update(users).set({ mainAccountId: currentId }).where(eq(users.id, userId));
  // No categories: no bills reserved, so Play is purely balance − allocations.
  await db.insert(categoryGroups).values({ userId, name: 'Everything' });
});

afterAll(async () => {
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

describe('Pay rise set-aside (dev DB)', () => {
  it('runs the percentages on the old pay and sets the rest aside', async () => {
    await setUser({ baseline: BASELINE });
    const split = await getPaydaySplit(userId, MONTH);

    expect(split.payMinor).toBe(PAY); // hero still shows what landed
    expect(split.splitBaseMinor).toBe(BASELINE);
    expect(split.setAsideMinor).toBe(ASIDE);
    expect(split.resolved.investMinor).toBe(TEN_PCT);
    expect(split.resolved.giveMinor).toBe(TEN_PCT);
    expect(split.resolved.selfInvestMinor).toBe(TEN_PCT);
  });

  it('holds the excess out of Play while it waits to be moved', async () => {
    await setUser({ baseline: BASELINE });
    await setBalance(currentId, PAY);
    const p = await play();

    expect(p.untransferredAllocationsMinor).toBe(TEN_PCT * 3 + ASIDE);
    expect(p.leftMinor).toBe(PAY - TEN_PCT * 3 - ASIDE);
  });

  it('THE DOUBLE-COUNT: moving it to the pot changes Play by nothing', async () => {
    await setUser({ baseline: BASELINE });
    await setBalance(currentId, PAY);
    const before = (await play()).leftMinor;

    const [txn] = await db
      .insert(transactions)
      .values({
        userId,
        type: 'transfer' as const,
        accountId: currentId,
        transferAccountId: potId,
        amountMinor: ASIDE,
        date: '2026-11-10',
        note: 'Set aside — payday',
      })
      .returning({ id: transactions.id });
    await setBalance(currentId, PAY - ASIDE);
    await setBalance(potId, ASIDE);
    await setUser({ baseline: BASELINE, transfers: { set_aside: txn!.id } });

    const after = await play();
    expect(after.spendableBalanceMinor).toBe(PAY - ASIDE);
    expect(after.untransferredAllocationsMinor).toBe(TEN_PCT * 3);
    expect(after.leftMinor).toBe(before);
  });

  it('with no baseline, nothing changes', async () => {
    await setUser({ baseline: null });
    await setBalance(currentId, PAY);
    const split = await getPaydaySplit(userId, MONTH);
    expect(split.setAsideMinor).toBe(0);
    expect(split.splitBaseMinor).toBe(PAY);
    expect(split.resolved.investMinor).toBe(28000); // 10% of the new pay
  });

  it('pay at or below the baseline sets nothing aside', async () => {
    await setUser({ baseline: BASELINE, gross: 200000 });
    const split = await getPaydaySplit(userId, MONTH);
    expect(split.setAsideMinor).toBe(0);
    expect(split.splitBaseMinor).toBe(200000);
  });

  it('stacks with a reimbursement: the rise is measured on real earnings only', async () => {
    // £3,000.00 landed: £2,800.00 of pay plus £200.00 of expenses.
    await setUser({ baseline: BASELINE, gross: 300000, reimbursement: 20000 });
    const split = await getPaydaySplit(userId, MONTH);
    expect(split.reimbursementMinor).toBe(20000);
    expect(split.setAsideMinor).toBe(ASIDE);
    expect(split.splitBaseMinor).toBe(BASELINE);
    // Every part adds back to the deposit.
    expect(split.splitBaseMinor + split.setAsideMinor + split.reimbursementMinor).toBe(
      300000,
    );
  });

  it('self-employed: tax is on the full pay, and comes out of the rise', async () => {
    await setUser({ baseline: BASELINE });
    await db
      .update(users)
      .set({ selfEmployed: true, taxPercent: 20 })
      .where(eq(users.id, userId));
    await setBalance(currentId, PAY);

    const split = await getPaydaySplit(userId, MONTH);
    expect(split.resolved.taxMinor).toBe(56000); // 20% of £2,800.00
    expect(split.resolved.investMinor).toBe(TEN_PCT); // still on the old pay
    expect(split.setAsideMinor).toBe(ASIDE - 6000); // rise less its tax

    // Everything on screen adds back to what landed.
    expect(
      split.resolved.taxMinor +
        split.resolved.investMinor +
        split.resolved.giveMinor +
        split.resolved.selfInvestMinor +
        split.resolved.playMinor +
        split.setAsideMinor,
    ).toBe(PAY);

    // Play holds back tax + the three buckets + the set-aside, nothing twice.
    const p = await play();
    expect(p.leftMinor).toBe(split.resolved.playMinor);

    await db
      .update(users)
      .set({ selfEmployed: false, taxPercent: 0 })
      .where(eq(users.id, userId));
  });
});
