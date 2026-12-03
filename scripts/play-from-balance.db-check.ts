/**
 * End-to-end check that Play money reads from the real account balance,
 * against the DEV branch.
 *
 * The pure arithmetic is covered in math.test.ts. What this proves is the
 * *wiring*, which is where it can actually go wrong: that it reads the right
 * account, counts only own-budget categories as remaining bills, and subtracts
 * exactly the payday buckets that haven't been moved out yet.
 *
 * The invariants that matter are the ones about things NOT changing — moving a
 * savings bucket, or paying a bill, must leave Play alone, because both sides
 * of the sum move together. Those are what a double-count would break.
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
const { categories, categoryGroups, financialAccounts, transactions, users } = await import(
  '@/lib/db/schema'
);
const { getBudgetSnapshot } = await import('@/lib/budget/queries');

const MONTH = new Date(Date.UTC(2026, 7, 10)); // 10 August 2026

const BALANCE = 120000; // £1,200 in the current account
const BILLS_BUDGET = 40000; // £400 of bills this month
const PAY = 100000; // £1,000 last pay → 10% invest = £100

let userId = '';
let currentId = '';
let potId = '';
let cashId = '';
let billsId = '';
let funId = '';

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

/** A spend, with the balance effect the app would apply. */
async function spend(categoryId: string, amountMinor: number, accountId = currentId) {
  await db.insert(transactions).values({
    userId,
    type: 'spend' as const,
    accountId,
    categoryId,
    amountMinor,
    date: '2026-08-10',
  });
  await nudgeBalance(accountId, -amountMinor);
}

/** A transfer, with both balance effects — exactly what `applyBalanceEffect` does. */
async function transfer(fromId: string, toId: string, amountMinor: number) {
  await db.insert(transactions).values({
    userId,
    type: 'transfer' as const,
    accountId: fromId,
    transferAccountId: toId,
    amountMinor,
    date: '2026-08-10',
  });
  await nudgeBalance(fromId, -amountMinor);
  await nudgeBalance(toId, amountMinor);
}

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({
      email: `play-balance-check-${Date.now()}@example.invalid`,
      investPercent: 10,
      givePercent: 0,
      selfInvestPercent: 0,
      lastPaydayAmountMinor: PAY,
      lastPaydayAt: new Date(Date.UTC(2026, 7, 1)),
    })
    .returning({ id: users.id });
  userId = u!.id;

  const accts = await db
    .insert(financialAccounts)
    .values([
      { userId, name: 'Current', type: 'checking' as const, balanceMinor: BALANCE },
      { userId, name: 'Investing pot', type: 'savings' as const, balanceMinor: 0 },
      { userId, name: 'Cash', type: 'cash' as const, balanceMinor: 0 },
    ])
    .returning({ id: financialAccounts.id, name: financialAccounts.name });
  currentId = accts.find((a) => a.name === 'Current')!.id;
  potId = accts.find((a) => a.name === 'Investing pot')!.id;
  cashId = accts.find((a) => a.name === 'Cash')!.id;

  await db.update(users).set({ mainAccountId: currentId }).where(eq(users.id, userId));

  const [grp] = await db
    .insert(categoryGroups)
    .values({ userId, name: 'Everything' })
    .returning({ id: categoryGroups.id });

  const cats = await db
    .insert(categories)
    .values([
      { userId, groupId: grp!.id, name: 'Bills', defaultAmountMinor: BILLS_BUDGET },
      { userId, groupId: grp!.id, name: 'Fun', defaultAmountMinor: 0, fundedFromPlay: true },
    ])
    .returning({ id: categories.id, name: categories.name });
  billsId = cats.find((c) => c.name === 'Bills')!.id;
  funId = cats.find((c) => c.name === 'Fun')!.id;
});

afterAll(async () => {
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

describe('Play money from the account balance (dev DB)', () => {
  it('is balance minus bills left minus allocations not yet moved out', () => {
    // £1,200 − £400 bills − £100 invest still sitting in the account = £700.
    return play().then((p) => {
      expect(p.spendableBalanceMinor).toBe(BALANCE);
      expect(p.remainingExpensesMinor).toBe(BILLS_BUDGET);
      expect(p.untransferredAllocationsMinor).toBe(10000);
      expect(p.leftMinor).toBe(70000);
    });
  });

  it('THE DOUBLE-COUNT: moving the savings bucket out changes nothing', async () => {
    const before = (await play()).leftMinor;

    // The real transfer: £100 leaves the current account for the pot, and the
    // payday state records it as transferred.
    const [txn] = await db
      .insert(transactions)
      .values({
        userId,
        type: 'transfer' as const,
        accountId: currentId,
        transferAccountId: potId,
        amountMinor: 10000,
        date: '2026-08-10',
        note: 'Investing — payday',
      })
      .returning({ id: transactions.id });
    await nudgeBalance(currentId, -10000);
    await nudgeBalance(potId, 10000);
    await db
      .update(users)
      .set({
        paydayState: {
          incomeTxnId: null,
          overrides: {},
          transfers: { invest: txn!.id },
        },
      })
      .where(eq(users.id, userId));

    const after = await play();
    // The balance fell by £100 and the un-moved term fell by £100. If Play
    // subtracted both, or neither, this is where it would show.
    expect(after.spendableBalanceMinor).toBe(BALANCE - 10000);
    expect(after.untransferredAllocationsMinor).toBe(0);
    expect(after.leftMinor).toBe(before);
  });

  it('a Play spend reduces it by exactly that amount, once', async () => {
    const before = (await play()).leftMinor;
    await spend(funId, 2500);
    const after = await play();
    expect(after.leftMinor).toBe(before - 2500);
    // Still reported as spend for the "£X spent" line, but not subtracted again.
    expect(after.spentMinor).toBe(2500);
  });

  it('paying a bill changes nothing — balance and bills left fall together', async () => {
    const before = (await play()).leftMinor;
    await spend(billsId, 15000);
    const after = await play();
    expect(after.remainingExpensesMinor).toBe(BILLS_BUDGET - 15000);
    expect(after.leftMinor).toBe(before);
  });

  it('overspending a bill category does not hand the overspend back as spendable', async () => {
    const before = (await play()).leftMinor;
    // £250 more on Bills, which only had £250 of budget left — spend £400.
    await spend(billsId, 40000);
    const after = await play();
    // Bills left floors at 0 rather than going negative, so Play falls by the
    // part that went past the envelope, not by the whole £400.
    expect(after.remainingExpensesMinor).toBe(0);
    expect(after.leftMinor).toBe(before - (40000 - 25000));
  });

  // Withdrawing ~£100 once dropped Play by ~£100.
  // Withdrawing cash doesn't spend it, so Play must not move.
  it('THE WITHDRAWAL: moving money to the Cash account changes nothing', async () => {
    const before = await play();
    await transfer(currentId, cashId, 10000);
    const after = await play();

    // Both accounts are in the spendable total, so the transfer nets to zero.
    expect(after.spendableBalanceMinor).toBe(before.spendableBalanceMinor);
    expect(after.leftMinor).toBe(before.leftMinor);
  });

  it('but actually spending the cash reduces Play, once', async () => {
    const before = (await play()).leftMinor;
    await spend(funId, 2000, cashId);
    expect((await play()).leftMinor).toBe(before - 2000);
  });

  it('ignores an archived cash account', async () => {
    const before = (await play()).leftMinor;
    await db.insert(financialAccounts).values({
      userId,
      name: 'Old wallet',
      type: 'cash' as const,
      balanceMinor: 50000,
      archived: true,
    });
    expect((await play()).leftMinor).toBe(before);
  });

  it('counts an account once when it is both the main account and cash', async () => {
    // The OR could double-count if this were two queries added together.
    await db.update(users).set({ mainAccountId: cashId }).where(eq(users.id, userId));
    const [cash] = await db
      .select({ balanceMinor: financialAccounts.balanceMinor })
      .from(financialAccounts)
      .where(eq(financialAccounts.id, cashId));

    expect((await play()).spendableBalanceMinor).toBe(cash!.balanceMinor);

    await db.update(users).set({ mainAccountId: currentId }).where(eq(users.id, userId));
  });
});
