/**
 * Sync correcting an amount Monzo amended after import, against the DEV branch.
 *
 * The bug these cover, reported 2026-08-16 and previously on 2026-07-13 as a
 * 64p gap: a card payment authorises at one figure and settles at another,
 * Monzo amends the transaction in place, and the app kept the authorisation
 * amount for good. Nothing re-read it, so `financial_accounts.balance_minor`
 * stayed wrong by the difference and "Check vs Monzo" reported drift no sync
 * could ever clear.
 *
 * Driven through `applyMonzoTransaction` with synthetic Monzo payloads, so it
 * exercises the real insert/correct path with no network.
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
const { applyMonzoTransaction } = await import('@/lib/monzo/sync');
const { archiveTransaction } = await import('@/lib/transactions/soft-delete');
const { applyBalanceEffect } = await import('@/lib/transactions/balance');

const START_BALANCE = 100000; // £1,000
const AUTHORISED = 1000; // £10.00 held at the pump
const SETTLED = 766; // £7.66 actually taken — a £2.34 gap

let userId = '';
let accountId = '';
let coverAccountId = '';

/** A Monzo transaction payload, trimmed to the fields sync reads. */
function monzoTxn(id: string, amount: number, created = '2026-08-14T09:15:00.000Z') {
  return {
    id,
    amount, // signed, Monzo convention: negative = money out
    created,
    description: 'SHELL FILLING STATION',
    merchant: { name: 'Shell' },
    decline_reason: null,
    scheme: 'mastercard',
  } as unknown as Parameters<typeof applyMonzoTransaction>[2];
}

async function balance(id = accountId): Promise<number> {
  const [a] = await db
    .select({ balanceMinor: financialAccounts.balanceMinor })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, id))
    .limit(1);
  return a!.balanceMinor;
}

async function rowFor(externalId: string) {
  const [r] = await db
    .select()
    .from(transactions)
    .where(eq(transactions.externalId, externalId))
    .limit(1);
  return r;
}

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({
      email: `sync-correct-check-${Date.now()}@example.invalid`,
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

  const [pot] = await db
    .insert(financialAccounts)
    .values({ userId, name: 'Savings', type: 'savings' as const, balanceMinor: 50000 })
    .returning({ id: financialAccounts.id });
  coverAccountId = pot!.id;

  const [grp] = await db
    .insert(categoryGroups)
    .values({ userId, name: 'Everything' })
    .returning({ id: categoryGroups.id });
  await db
    .insert(categories)
    .values({ userId, groupId: grp!.id, name: 'Fuel', defaultAmountMinor: 20000 });
});

afterAll(async () => {
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

describe('sync corrects an amount Monzo amended (dev DB)', () => {
  it('imports the authorisation, then rewrites it to the settled figure exactly once', async () => {
    // Thursday: the pump holds £10.00.
    const first = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_fuel', -AUTHORISED));
    expect(first.outcome).toBe('imported');
    expect(await balance()).toBe(START_BALANCE - AUTHORISED);

    // Saturday: it settles at £7.66. Same Monzo id, new amount.
    const second = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_fuel', -SETTLED));
    expect(second.outcome).toBe('corrected');

    const row = await rowFor('tx_fuel');
    expect(row!.amountMinor).toBe(SETTLED);
    // This is the assertion the whole fix exists for: the £2.34 is back.
    expect(await balance()).toBe(START_BALANCE - SETTLED);
  });

  it('is idempotent — re-reading the settled figure changes nothing', async () => {
    // The settlement window re-reads the same week on every sync, so this path
    // runs many times per transaction. It must not nudge the balance each time.
    const before = await balance();
    const again = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_fuel', -SETTLED));
    expect(again.outcome).toBe('unchanged');
    expect(await balance()).toBe(before);
  });

  it('applies a correction once when several syncs run it at the same moment', async () => {
    // Live 2026-10-07: Monzo settled two payments within a second, each fired a
    // webhook, each webhook ran a full sync, and every sync read the row at the
    // authorised 960 before any had written. All of them applied the 1p
    // correction, so the balance dropped 4p for a 1p change.
    await applyMonzoTransaction(userId, accountId, monzoTxn('tx_burst', -960));
    const before = await balance();

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        applyMonzoTransaction(userId, accountId, monzoTxn('tx_burst', -961)),
      ),
    );

    expect(results.filter((r) => r.outcome === 'corrected')).toHaveLength(1);
    expect((await rowFor('tx_burst'))!.amountMinor).toBe(961);
    expect(await balance()).toBe(before - 1);
  });

  it('corrects upwards too, when the settled figure is larger', async () => {
    await applyMonzoTransaction(userId, accountId, monzoTxn('tx_tip', -2000));
    const before = await balance();
    const r = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_tip', -2300));
    expect(r.outcome).toBe('corrected');
    expect(await balance()).toBe(before - 300);
  });

  it('will not touch a covered spend, and flags it instead', async () => {
    // The paired cover transfer's amount is dictated by the spend. Changing one
    // side alone leaves both account balances wrong, so sync refuses.
    await applyMonzoTransaction(userId, accountId, monzoTxn('tx_covered', -5000));
    await db
      .update(transactions)
      .set({ coveredFromAccountId: coverAccountId, coverTransferId: crypto.randomUUID() })
      .where(eq(transactions.externalId, 'tx_covered'));

    const before = await balance();
    const r = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_covered', -4500));

    expect(r.outcome).toBe('needsAttention');
    expect(r.outcome === 'needsAttention' && r.attention.reason).toBe('covered');
    expect((await rowFor('tx_covered'))!.amountMinor).toBe(5000);
    expect(await balance()).toBe(before);
  });

  it("will not touch the income the current payday was adopted from", async () => {
    // `users.lastPaydayAmountMinor` was copied off this row and drives the
    // payday split and Play money. Silently changing it desyncs the pot.
    await applyMonzoTransaction(userId, accountId, monzoTxn('tx_salary', 250000));
    const salary = await rowFor('tx_salary');
    await db
      .update(users)
      .set({
        paydayState: { incomeTxnId: salary!.id, incomeTxnAdopted: true, overrides: {}, transfers: {} },
      })
      .where(eq(users.id, userId));

    const before = await balance();
    const r = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_salary', 250500));

    expect(r.outcome).toBe('needsAttention');
    expect(r.outcome === 'needsAttention' && r.attention.reason).toBe('payday');
    expect((await rowFor('tx_salary'))!.amountMinor).toBe(250000);
    expect(await balance()).toBe(before);

    await db.update(users).set({ paydayState: null }).where(eq(users.id, userId));
  });

  it('will not touch a row whose direction flipped', async () => {
    await applyMonzoTransaction(userId, accountId, monzoTxn('tx_refunded', -1500));
    const before = await balance();
    const r = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_refunded', 1500));

    expect(r.outcome).toBe('needsAttention');
    expect(r.outcome === 'needsAttention' && r.attention.reason).toBe('type-changed');
    expect(await balance()).toBe(before);
  });
});

describe('the widened window cannot resurrect a deleted transaction (dev DB)', () => {
  it('leaves a transaction the user deleted deleted', async () => {
    // Soft delete moves the row out of `transactions`, so the dedup check
    // cannot see it. With a ten-minute window that was nearly unreachable;
    // re-reading a week of transactions makes it a certainty.
    await applyMonzoTransaction(userId, accountId, monzoTxn('tx_deleted', -3300));
    const row = await rowFor('tx_deleted');

    await db.transaction(async (tx) => {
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

    const afterDelete = await balance();
    const r = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_deleted', -3300));

    expect(r.outcome).toBe('skipped');
    expect(await rowFor('tx_deleted')).toBeUndefined();
    expect(await balance()).toBe(afterDelete);
  });
});
