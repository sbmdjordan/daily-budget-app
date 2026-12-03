/**
 * Pot → current account withdrawals, against the DEV branch.
 *
 * Opt-in only — `npm test` never runs it:
 *   npx vitest run --config scripts/vitest.db-check.config.ts scripts/pot-withdrawal.db-check.ts
 *
 * Pots are pre-linked (`monzoPotId` set), so no network is touched.
 */
import { config } from 'dotenv';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';

config({ path: '.env.local' });

const HOST = (process.env.DATABASE_URL ?? '').match(/@([^/]*)/)?.[1] ?? '';
if (!HOST.includes(process.env.DEV_DB_HOST || '(DEV_DB_HOST not set)')) {
  throw new Error(`Refusing to run — expected the Neon dev branch, got "${HOST}"`);
}

const { db } = await import('@/lib/db/client');
const { deletedTransactions, financialAccounts, transactions, users } = await import(
  '@/lib/db/schema'
);
const { applyMonzoTransaction } = await import('@/lib/monzo/sync');
const { archiveTransaction } = await import('@/lib/transactions/soft-delete');

const TZ = 'Asia/Tokyo';
const POT = 'pot_0000TESTPOT1';
const OTHER_POT = 'pot_0000UNKNOWN9';

let userId = '';
let mainId = '';
let potAcct = '';
let n = 0;

function potMove(amount: number, over: Record<string, unknown> = {}) {
  n += 1;
  return {
    id: `tx_pot_check_${Date.now()}_${n}`,
    amount,
    created: new Date().toISOString(),
    description: POT,
    merchant: null,
    decline_reason: null,
    scheme: 'uk_retail_pot',
    metadata: { pot_id: POT },
    ...over,
  } as unknown as Parameters<typeof applyMonzoTransaction>[2];
}

async function bal(id: string) {
  const [a] = await db
    .select({ b: financialAccounts.balanceMinor })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, id));
  return a!.b;
}

const transfers = () =>
  db
    .select()
    .from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.type, 'transfer')));

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({ email: `pot-check-${Date.now()}@example.invalid`, timezone: TZ })
    .returning({ id: users.id });
  userId = u!.id;
});

beforeEach(async () => {
  await db.delete(transactions).where(eq(transactions.userId, userId));
  await db.delete(deletedTransactions).where(eq(deletedTransactions.userId, userId));
  await db.delete(financialAccounts).where(eq(financialAccounts.userId, userId));
  const accts = await db
    .insert(financialAccounts)
    .values([
      { userId, name: 'Monzo', type: 'checking' as const, balanceMinor: 10000 },
      { userId, name: 'Rent pot', type: 'savings' as const, balanceMinor: 50000, monzoPotId: POT },
    ])
    .returning({ id: financialAccounts.id, name: financialAccounts.name });
  mainId = accts.find((a) => a.name === 'Monzo')!.id;
  potAcct = accts.find((a) => a.name === 'Rent pot')!.id;
});

afterAll(async () => {
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

describe('pot withdrawal sync (dev DB)', () => {
  it('records a withdrawal as a transfer: pot down, current up, once', async () => {
    const t = potMove(20000);
    expect((await applyMonzoTransaction(userId, mainId, t, TZ)).outcome).toBe('imported');
    expect(await bal(mainId)).toBe(30000);
    expect(await bal(potAcct)).toBe(30000);

    // Webhooks re-read the same window: a repeat must change nothing.
    expect((await applyMonzoTransaction(userId, mainId, t, TZ)).outcome).toBe('unchanged');
    expect(await bal(mainId)).toBe(30000);
    expect(await bal(potAcct)).toBe(30000);
    const rows = await transfers();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.accountId).toBe(potAcct);
    expect(rows[0]!.transferAccountId).toBe(mainId);
    expect(rows[0]!.source).toBe('monzo');
  });

  it('adopts a hand-logged transfer instead of counting it twice', async () => {
    const [hand] = await db
      .insert(transactions)
      .values({
        userId,
        type: 'transfer',
        accountId: potAcct,
        transferAccountId: mainId,
        amountMinor: 20000,
        date: new Date().toISOString().slice(0, 10),
        source: 'manual',
      })
      .returning({ id: transactions.id });
    // The hand-logged transfer already moved the balances.
    await db.update(financialAccounts).set({ balanceMinor: 30000 }).where(eq(financialAccounts.id, mainId));
    await db.update(financialAccounts).set({ balanceMinor: 30000 }).where(eq(financialAccounts.id, potAcct));

    const t = potMove(20000);
    expect((await applyMonzoTransaction(userId, mainId, t, TZ)).outcome).toBe('unchanged');
    expect(await bal(mainId)).toBe(30000);
    expect(await bal(potAcct)).toBe(30000);
    const rows = await transfers();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(hand!.id);
    expect(rows[0]!.externalId).toBe(t.id);

    expect((await applyMonzoTransaction(userId, mainId, t, TZ)).outcome).toBe('unchanged');
    expect(await transfers()).toHaveLength(1);
  });

  it('does not adopt a different amount, an old one, or another pot', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const old = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
    const [other] = await db
      .insert(financialAccounts)
      .values({ userId, name: 'Other', type: 'savings' as const, balanceMinor: 0 })
      .returning({ id: financialAccounts.id });
    await db.insert(transactions).values([
      { userId, type: 'transfer', accountId: potAcct, transferAccountId: mainId, amountMinor: 19999, date: today, source: 'manual' },
      { userId, type: 'transfer', accountId: potAcct, transferAccountId: mainId, amountMinor: 20000, date: old, source: 'manual' },
      { userId, type: 'transfer', accountId: other!.id, transferAccountId: mainId, amountMinor: 20000, date: today, source: 'manual' },
    ]);
    expect((await applyMonzoTransaction(userId, mainId, potMove(20000), TZ)).outcome).toBe('imported');
    expect(await bal(mainId)).toBe(30000);
    expect(await bal(potAcct)).toBe(30000);
  });

  it('records a deposit into the pot: current down, pot up, once', async () => {
    const t = potMove(-7000);
    expect((await applyMonzoTransaction(userId, mainId, t, TZ)).outcome).toBe('imported');
    expect(await bal(mainId)).toBe(3000);
    expect(await bal(potAcct)).toBe(57000);
    expect((await applyMonzoTransaction(userId, mainId, t, TZ)).outcome).toBe('unchanged');
    expect(await bal(mainId)).toBe(3000);
    const rows = await transfers();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.accountId).toBe(mainId);
    expect(rows[0]!.transferAccountId).toBe(potAcct);
  });

  it('money passed through a pot nets to zero on the current account', async () => {
    await applyMonzoTransaction(userId, mainId, potMove(-10000), TZ);
    await applyMonzoTransaction(userId, mainId, potMove(10000), TZ);
    expect(await bal(mainId)).toBe(10000);
    expect(await bal(potAcct)).toBe(50000);
  });

  it('adopts a deposit already recorded by hand, in the right direction only', async () => {
    const today = new Date().toISOString().slice(0, 10);
    // Wrong direction (pot -> main) must NOT be adopted by a deposit.
    await db.insert(transactions).values({ userId, type: 'transfer', accountId: potAcct, transferAccountId: mainId, amountMinor: 7000, date: today, source: 'manual' });
    const [hand] = await db
      .insert(transactions)
      .values({ userId, type: 'transfer', accountId: mainId, transferAccountId: potAcct, amountMinor: 7000, date: today, source: 'manual' })
      .returning({ id: transactions.id });
    const t = potMove(-7000);
    expect((await applyMonzoTransaction(userId, mainId, t, TZ)).outcome).toBe('unchanged');
    const rows = await transfers();
    expect(rows.find((r) => r.id === hand!.id)!.externalId).toBe(t.id);
    expect(rows.filter((r) => r.externalId === t.id)).toHaveLength(1);
  });

  it('Mark transferred claims a deposit sync already recorded instead of adding another', async () => {
    const { markBucketTransferredForUser } = await import('@/lib/budget/payday-mutations');
    await db
      .update(users)
      .set({
        mainAccountId: mainId,
        selfEmployed: false,
        investPercent: 10,
        lastPaydayAmountMinor: 100000,
        lastPaydayAt: new Date(Date.now() - 60 * 60 * 1000),
        bucketAccounts: { invest: potAcct },
        paydayState: { incomeTxnId: null, incomeTxnAdopted: true, overrides: {}, transfers: {} },
      })
      .where(eq(users.id, userId));
    // Invest bucket at 10% of £1,000 = £100.
    await applyMonzoTransaction(userId, mainId, potMove(-10000), TZ);
    expect(await bal(mainId)).toBe(0);
    const r = await markBucketTransferredForUser(userId, 'invest');
    expect(r.adoptedSyncedPayment).toBe(true);
    expect(await bal(mainId)).toBe(0); // not -10000
    expect(await bal(potAcct)).toBe(60000);
    expect(await transfers()).toHaveLength(1);
  });

  it('leaves declines and unknown pots alone', async () => {
    expect(
      (await applyMonzoTransaction(userId, mainId, potMove(5000, { decline_reason: 'X' }), TZ)).outcome,
    ).toBe('skipped');
    const unknown = potMove(5000, { description: OTHER_POT, metadata: { pot_id: OTHER_POT } });
    const r = await applyMonzoTransaction(userId, mainId, unknown, TZ);
    // No Monzo connection on the test user, so the pot cannot be matched.
    expect(r.outcome).toBe('skipped');
    expect(await bal(mainId)).toBe(10000);
    expect(await bal(potAcct)).toBe(50000);
    expect(await transfers()).toHaveLength(0);
  });

  it('does not bring back a transfer the user deleted', async () => {
    const t = potMove(20000);
    await applyMonzoTransaction(userId, mainId, t, TZ);
    const [row] = await transfers();
    await db.transaction(async (tx) => {
      // Mirrors a delete: the caller reverses the balance, then archives.
      await archiveTransaction(tx, userId, row!, 'manual');
    });
    expect((await applyMonzoTransaction(userId, mainId, t, TZ)).outcome).toBe('skipped');
    expect(await transfers()).toHaveLength(0);
  });

  it('is user-scoped: another user\'s pot with the same id is never used', async () => {
    const [u2] = await db
      .insert(users)
      .values({ email: `pot-check-2-${Date.now()}@example.invalid`, timezone: TZ })
      .returning({ id: users.id });
    try {
      const [theirMain] = await db
        .insert(financialAccounts)
        .values({ userId: u2!.id, name: 'Monzo', type: 'checking' as const, balanceMinor: 1 })
        .returning({ id: financialAccounts.id });
      const r = await applyMonzoTransaction(u2!.id, theirMain!.id, potMove(5000), TZ);
      expect(r.outcome).toBe('skipped');
      expect(await bal(potAcct)).toBe(50000);
    } finally {
      await db.delete(users).where(eq(users.id, u2!.id));
    }
  });
});
