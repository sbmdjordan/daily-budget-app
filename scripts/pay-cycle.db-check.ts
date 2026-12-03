/**
 * End-to-end check that Play money runs payday-to-payday, against the DEV branch.
 *
 * Reproduces the bug: last paid 28 July, not yet paid again, and at
 * midnight on 1 August Play money jumped back to the full pot because the
 * spend was summed over the calendar month. The unit tests in cycle.test.ts
 * cover the date arithmetic; this proves the actual SQL window, which is where
 * the bug lived.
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
const { categories, categoryGroups, financialAccounts, transactions, users } = await import(
  '@/lib/db/schema'
);
const { getBudgetSnapshot } = await import('@/lib/budget/queries');

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

/** Paid 28 July, still unpaid on 2 August. */
const PAYDAY = utc(2026, 7, 28);
const JUL_31 = utc(2026, 7, 31);
const AUG_2 = utc(2026, 8, 2);

const PAY = 200000; // £2,000

let userId = '';
let currentId = '';
let funId = '';
let billsId = '';

/** Snapshot as of a given day — `month` and `today` both move, as in the app. */
async function on(day: Date) {
  const s = await getBudgetSnapshot(userId, day, day);
  return {
    play: s.play,
    bills: s.groups.flatMap((g) => g.rows).find((r) => r.name === 'Bills')!,
    fun: s.play.rows.find((r) => r.name === 'Fun')!,
  };
}

async function spend(categoryId: string, amountMinor: number, date: Date) {
  await db.insert(transactions).values({
    userId,
    type: 'spend' as const,
    accountId: currentId,
    categoryId,
    amountMinor,
    date: date.toISOString().slice(0, 10),
  });
}

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({
      email: `pay-cycle-check-${Date.now()}@example.invalid`,
      lastPaydayAmountMinor: PAY,
      lastPaydayAt: PAYDAY,
      investPercent: 0,
      givePercent: 0,
      selfInvestPercent: 0,
    })
    .returning({ id: users.id });
  userId = u!.id;

  const [acct] = await db
    .insert(financialAccounts)
    .values({ userId, name: 'Current', type: 'checking' as const, balanceMinor: PAY })
    .returning({ id: financialAccounts.id });
  currentId = acct!.id;
  // Play is measured from this account's balance now, so the scenario has to
  // name it. Without a main account there is nothing to measure against.
  await db.update(users).set({ mainAccountId: currentId }).where(eq(users.id, userId));

  const [grp] = await db
    .insert(categoryGroups)
    .values({ userId, name: 'Everything' })
    .returning({ id: categoryGroups.id });

  const cats = await db
    .insert(categories)
    .values([
      // Own-budget envelope — must still reset on the 1st (bills are monthly).
      { userId, groupId: grp!.id, name: 'Bills', defaultAmountMinor: 50000 },
      // From-Play — must follow the pay cycle, not the calendar month.
      { userId, groupId: grp!.id, name: 'Fun', defaultAmountMinor: 0, fundedFromPlay: true },
    ])
    .returning({ id: categories.id, name: categories.name });
  billsId = cats.find((c) => c.name === 'Bills')!.id;
  funId = cats.find((c) => c.name === 'Fun')!.id;

  // £120 of Play spending after payday but before month end, plus a bill.
  await spend(funId, 12000, utc(2026, 7, 30));
  await spend(billsId, 20000, utc(2026, 7, 30));
});

afterAll(async () => {
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

describe('Play money runs payday-to-payday (dev DB)', () => {
  it('draws down the pot on 31 July', async () => {
    const s = await on(JUL_31);
    expect(s.fun.spentMinor).toBe(12000);
    expect(s.play.spentMinor).toBe(12000);
    expect(s.play.cycleStartYmd).toBe('2026-07-28');
  });

  it('THE BUG: crossing into August must not drop the from-Play spend', async () => {
    const jul = await on(JUL_31);
    const aug = await on(AUG_2);

    // The original bug: at midnight on the 1st every pre-August spend fell out
    // of a calendar-month window and the pot read full again. The window is
    // what this proves, and it still holds.
    expect(aug.play.spentMinor).toBe(12000);
    expect(aug.fun.spentMinor).toBe(12000);
    expect(jul.play.spentMinor).toBe(aug.play.spentMinor);

    // `leftMinor` is no longer derived from the pot — it reads the account
    // balance minus bills still to pay (see playFromBalance). It therefore does
    // legitimately step down on the 1st, because a fresh month of bills is now
    // ahead. That is a real change in what's spendable, not a reset.
    expect(aug.play.leftMinor).toBe(jul.play.leftMinor - aug.play.remainingExpensesMinor + jul.play.remainingExpensesMinor);
  });

  it('keeps measuring from the July payday while August runs', async () => {
    const s = await on(AUG_2);
    expect(s.play.cycleStartYmd).toBe('2026-07-28');
    expect(s.play.daysSincePay).toBe(5);
    expect(s.play.estimatedDaysRemaining).toBe(26); // to the 28 Aug estimate
    expect(s.play.paydayDue).toBe(false);
  });

  it('counts August spending in the same July-anchored cycle', async () => {
    await spend(funId, 3000, utc(2026, 8, 1));
    const s = await on(AUG_2);
    expect(s.play.spentMinor).toBe(15000); // £120 July + £30 August
  });

  it('the daily average divides by days to payday, not days left in the month', async () => {
    const s = await on(AUG_2);
    // 26 days to the 28 Aug payday, not the 30 left in August.
    expect(s.play.estimatedDaysRemaining).toBe(26);
    // Floors at zero: a negative Play has no meaningful per-day figure.
    expect(s.play.dailyAvgMinor).toBeCloseTo(Math.max(0, s.play.leftMinor) / 26, 4);
  });

  it('flags a due payday without touching the pot', async () => {
    const s = await on(utc(2026, 9, 4)); // past the 28 Aug estimate
    expect(s.play.paydayDue).toBe(true);
    expect(s.play.estimatedDaysRemaining).toBe(0);
    expect(s.play.dailyAvgMinor).toBe(0); // no days to spread over
    // The pot itself is untouched — only recording a payday may replace it.
    expect(s.play.totalMinor).toBe((await on(AUG_2)).play.totalMinor);
    expect(s.play.spentMinor).toBe(15000);
  });

  it('own-budget envelopes still reset on the 1st (bills really are monthly)', async () => {
    const jul = await on(JUL_31);
    const aug = await on(AUG_2);
    expect(jul.bills.spentMinor).toBe(20000);
    expect(aug.bills.spentMinor).toBe(0); // fresh envelope in August
    expect(aug.bills.remainingMinor).toBe(50000);
  });
});
