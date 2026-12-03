/**
 * End-to-end check for "Covered from another account" against the DEV branch.
 *
 * Local browser testing of authed pages is blocked (Resend sandbox only
 * delivers magic links to the Resend account owner), so the established
 * pattern here is to exercise the real SQL against real rows from a script.
 * This one covers a £49.99 subscription spend in an own-budget
 * category, funded by moving £49.99 in from another account.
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

const today = new Date();
const ymd = today.toISOString().slice(0, 10);

let userId = '';
let currentId = '';
let potId = '';
let subsId = '';
let otherId = '';
let spendId = '';
/** Play money left with no spending at all — the number that must not move. */
let basePlayLeft = 0;

async function snapshot() {
  const s = await getBudgetSnapshot(userId, today, today);
  return {
    subs: s.groups.flatMap((g) => g.rows).find((r) => r.name === 'Subscriptions')!,
    other: s.play.rows.find((r) => r.name === 'Other')!,
    play: s.play,
  };
}

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({
      email: `covered-check-${Date.now()}@example.invalid`,
      lastPaydayAmountMinor: 200000, // £2,000 pay
      investPercent: 0,
      givePercent: 0,
      selfInvestPercent: 0,
    })
    .returning({ id: users.id });
  userId = u!.id;

  const accts = await db
    .insert(financialAccounts)
    .values([
      { userId, name: 'Current', type: 'checking' as const, balanceMinor: 100000 },
      { userId, name: 'Investing in myself', type: 'savings' as const, balanceMinor: 50000 },
    ])
    .returning({ id: financialAccounts.id, name: financialAccounts.name });
  currentId = accts.find((a) => a.name === 'Current')!.id;
  potId = accts.find((a) => a.name === 'Investing in myself')!.id;

  const [grp] = await db
    .insert(categoryGroups)
    .values({ userId, name: 'Bills' })
    .returning({ id: categoryGroups.id });

  const cats = await db
    .insert(categories)
    .values([
      // Own-budget: £20/mo envelope for subscriptions.
      { userId, groupId: grp!.id, name: 'Subscriptions', defaultAmountMinor: 2000 },
      // From-Play: no envelope, draws down the shared Play pool.
      {
        userId,
        groupId: grp!.id,
        name: 'Other',
        defaultAmountMinor: 0,
        fundedFromPlay: true,
      },
    ])
    .returning({ id: categories.id, name: categories.name });
  subsId = cats.find((c) => c.name === 'Subscriptions')!.id;
  otherId = cats.find((c) => c.name === 'Other')!.id;
});

afterAll(async () => {
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

describe('covered spend (dev DB)', () => {
  it('baseline: full envelope, nothing spent', async () => {
    const s = await snapshot();
    expect(s.subs.remainingMinor).toBe(2000);
    expect(s.subs.coveredMinor).toBe(0);
    basePlayLeft = s.play.leftMinor;
  });

  it('uncovered £49.99 blows the Subscriptions envelope', async () => {
    const [row] = await db
      .insert(transactions)
      .values({
        userId,
        type: 'spend' as const,
        accountId: currentId,
        categoryId: subsId,
        amountMinor: 4999,
        date: ymd,
        payee: 'Example Subscription',
      })
      .returning({ id: transactions.id });
    spendId = row!.id;

    const s = await snapshot();
    expect(s.subs.spentMinor).toBe(4999);
    expect(s.subs.remainingMinor).toBe(2000 - 4999);
    expect(s.subs.coveredMinor).toBe(0);
  });

  it('marking it covered puts the envelope back exactly where it was', async () => {
    await db
      .update(transactions)
      .set({ coveredFromAccountId: potId })
      .where(eq(transactions.id, spendId));

    const s = await snapshot();
    expect(s.subs.spentMinor).toBe(0); // nothing drawn down
    expect(s.subs.coveredMinor).toBe(4999); // but still visible
    expect(s.subs.remainingMinor).toBe(2000);
    expect(s.play.leftMinor).toBe(basePlayLeft); // Play must not absorb it
  });

  it('a covered from-Play spend leaves the Play pool alone', async () => {
    await db.insert(transactions).values({
      userId,
      type: 'spend' as const,
      accountId: currentId,
      categoryId: otherId,
      amountMinor: 5000,
      date: ymd,
      coveredFromAccountId: potId,
    });

    const s = await snapshot();
    expect(s.other.spentMinor).toBe(0);
    expect(s.other.coveredMinor).toBe(5000);
    expect(s.play.leftMinor).toBe(basePlayLeft);
  });

  it('only the uncovered part of a category still draws the budget down', async () => {
    await db.insert(transactions).values({
      userId,
      type: 'spend' as const,
      accountId: currentId,
      categoryId: subsId,
      amountMinor: 1500,
      date: ymd,
    });

    const s = await snapshot();
    expect(s.subs.spentMinor).toBe(1500);
    expect(s.subs.coveredMinor).toBe(4999);
    expect(s.subs.remainingMinor).toBe(500);
  });
});
