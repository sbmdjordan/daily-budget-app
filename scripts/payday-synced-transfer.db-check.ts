/**
 * "Mark paid" on a payday bucket when Monzo also reports the payment, against
 * the DEV branch.
 *
 * The bug: tax and an expense reimbursement were moved to an account at
 * another bank, then marked paid. Monzo synced each payment as a spend, the
 * payday flow recorded each as a transfer, and the Monzo balance in the app
 * read low by the same amount — the same money taken off twice.
 *
 * Covers both orders (Monzo first, tap first), undo, a whole-payday reversal,
 * and the cases that must NOT be matched.
 *
 * Opt-in only — `npm test` never runs it:
 *   npx vitest run --config scripts/vitest.db-check.config.ts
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
const { categoryGroups, deletedTransactions, financialAccounts, transactions, users } =
  await import('@/lib/db/schema');
const { applyMonzoTransaction } = await import('@/lib/monzo/sync');
const { markBucketTransferredForUser, undoBucketTransferForUser, reverseCurrentPayday } =
  await import('@/lib/budget/payday-mutations');

const PAY = 100000; // £1,000 landed
const TAX = 15000; // 15%
const INVEST = 4000; // 4%
const TZ = 'Asia/Tokyo';

let userId = '';
let mainId = '';
let taxAcctId = '';
let potId = '';
let n = 0;

function monzoOut(amount: number) {
  n += 1;
  return {
    id: `tx_payday_check_${Date.now()}_${n}`,
    amount: -amount,
    created: new Date().toISOString(),
    description: 'ALEX EXAMPLE',
    counterparty: { name: 'Alex Example' },
    merchant: null,
    decline_reason: null,
    scheme: 'payport_faster_payments',
  } as unknown as Parameters<typeof applyMonzoTransaction>[2];
}

async function bal(id: string) {
  const [a] = await db
    .select({ b: financialAccounts.balanceMinor })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, id));
  return a!.b;
}

async function rowsOn(accountId: string) {
  return db.select().from(transactions).where(eq(transactions.accountId, accountId));
}

async function state() {
  const [u] = await db.select({ s: users.paydayState }).from(users).where(eq(users.id, userId));
  return u!.s!;
}

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({
      email: `payday-synced-check-${Date.now()}@example.invalid`,
      timezone: TZ,
      selfEmployed: true,
      taxPercent: 15,
      investPercent: 4,
      givePercent: 4,
      selfInvestPercent: 4,
    })
    .returning({ id: users.id });
  userId = u!.id;
  await db.insert(categoryGroups).values({ userId, name: 'Everything' });
});

beforeEach(async () => {
  // Fresh accounts and a fresh payday for every case.
  await db.delete(transactions).where(eq(transactions.userId, userId));
  await db.delete(deletedTransactions).where(eq(deletedTransactions.userId, userId));
  await db.update(users).set({ mainAccountId: null }).where(eq(users.id, userId));
  await db.delete(financialAccounts).where(eq(financialAccounts.userId, userId));
  const accts = await db
    .insert(financialAccounts)
    .values([
      { userId, name: 'Monzo', type: 'checking' as const, balanceMinor: PAY },
      { userId, name: 'Tax account', type: 'savings' as const, balanceMinor: 0 },
      { userId, name: 'Invest pot', type: 'savings' as const, balanceMinor: 0 },
    ])
    .returning({ id: financialAccounts.id, name: financialAccounts.name });
  mainId = accts.find((a) => a.name === 'Monzo')!.id;
  taxAcctId = accts.find((a) => a.name === 'Tax account')!.id;
  potId = accts.find((a) => a.name === 'Invest pot')!.id;
  await db
    .update(users)
    .set({
      mainAccountId: mainId,
      lastPaydayAmountMinor: PAY,
      lastPaydayAt: new Date(Date.now() - 60 * 60 * 1000),
      bucketAccounts: { tax: taxAcctId, invest: potId },
      paydayState: { incomeTxnId: null, incomeTxnAdopted: true, overrides: {}, transfers: {} },
    })
    .where(eq(users.id, userId));
});

afterAll(async () => {
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

describe('Mark paid when Monzo also reports the payment (dev DB)', () => {
  it('Monzo first: turns the synced spend into the transfer, money leaves once', async () => {
    expect((await applyMonzoTransaction(userId, mainId, monzoOut(TAX), TZ)).outcome).toBe(
      'imported',
    );
    expect(await bal(mainId)).toBe(PAY - TAX);

    const r = await markBucketTransferredForUser(userId, 'tax');
    expect(r.adoptedSyncedPayment).toBe(true);

    expect(await bal(mainId)).toBe(PAY - TAX); // not PAY - 2×TAX
    expect(await bal(taxAcctId)).toBe(TAX);
    const rows = await rowsOn(mainId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.type).toBe('transfer');
    expect(rows[0]!.transferAccountId).toBe(taxAcctId);
    expect(rows[0]!.externalId).not.toBeNull();
    expect((await state()).transfers.tax).toBe(rows[0]!.id);
  });

  it('tap first: the later Monzo payment links to the transfer instead of importing', async () => {
    const r = await markBucketTransferredForUser(userId, 'tax');
    expect(r.adoptedSyncedPayment).toBe(false);
    expect(await bal(mainId)).toBe(PAY - TAX);

    const payment = monzoOut(TAX);
    expect((await applyMonzoTransaction(userId, mainId, payment, TZ)).outcome).toBe('unchanged');
    expect(await bal(mainId)).toBe(PAY - TAX);
    const rows = await rowsOn(mainId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.externalId).toBe(payment.id);
    expect(rows[0]!.source).toBe('monzo');

    // The next sync re-reads the same payment inside its settlement window.
    expect((await applyMonzoTransaction(userId, mainId, payment, TZ)).outcome).toBe('unchanged');
    expect(await bal(mainId)).toBe(PAY - TAX);
  });

  it('undo on a bank-backed transfer turns it back into the spend — never deletes it', async () => {
    await applyMonzoTransaction(userId, mainId, monzoOut(TAX), TZ);
    await markBucketTransferredForUser(userId, 'tax');
    await undoBucketTransferForUser(userId, 'tax');

    expect(await bal(mainId)).toBe(PAY - TAX); // the money really left
    expect(await bal(taxAcctId)).toBe(0);
    const rows = await rowsOn(mainId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.type).toBe('spend');
    expect(rows[0]!.transferAccountId).toBeNull();
    expect(rows[0]!.needsReview).toBe(true);
    expect((await state()).transfers.tax).toBeUndefined();
  });

  it('undo on a plain pot transfer still deletes it and restores both balances', async () => {
    await markBucketTransferredForUser(userId, 'invest');
    expect(await bal(mainId)).toBe(PAY - INVEST);
    expect(await bal(potId)).toBe(INVEST);
    await undoBucketTransferForUser(userId, 'invest');
    expect(await bal(mainId)).toBe(PAY);
    expect(await bal(potId)).toBe(0);
    expect(await rowsOn(mainId)).toHaveLength(0);
  });

  it('reversing the whole payday keeps a bank-backed transfer as a spend', async () => {
    await applyMonzoTransaction(userId, mainId, monzoOut(TAX), TZ);
    await markBucketTransferredForUser(userId, 'tax');
    await markBucketTransferredForUser(userId, 'invest');
    await db.transaction((tx) => reverseCurrentPayday(tx, userId, null));
    const s = await state();
    await db.transaction((tx) => reverseCurrentPayday(tx, userId, s));

    expect(await bal(mainId)).toBe(PAY - TAX);
    expect(await bal(taxAcctId)).toBe(0);
    expect(await bal(potId)).toBe(0);
    const rows = await rowsOn(mainId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.type).toBe('spend');
  });

  it('does not swallow a spend of a different amount', async () => {
    await applyMonzoTransaction(userId, mainId, monzoOut(TAX + 1), TZ);
    const r = await markBucketTransferredForUser(userId, 'tax');
    expect(r.adoptedSyncedPayment).toBe(false);
    expect(await rowsOn(mainId)).toHaveLength(2);
  });

  it('does not swallow a spend the user already categorised by hand', async () => {
    await applyMonzoTransaction(userId, mainId, monzoOut(TAX), TZ);
    await db
      .update(transactions)
      .set({ humanReviewed: true })
      .where(and(eq(transactions.accountId, mainId), eq(transactions.type, 'spend')));
    const r = await markBucketTransferredForUser(userId, 'tax');
    expect(r.adoptedSyncedPayment).toBe(false);
  });

  it('a card purchase of the same amount imports as a spend, not into a pot transfer', async () => {
    await markBucketTransferredForUser(userId, 'invest'); // pot: never syncs, stays a candidate
    const purchase = {
      ...monzoOut(INVEST),
      merchant: { name: 'Shinsegae' },
      scheme: 'mastercard',
    } as unknown as Parameters<typeof applyMonzoTransaction>[2];
    expect((await applyMonzoTransaction(userId, mainId, purchase, TZ)).outcome).toBe('imported');
    expect(await bal(mainId)).toBe(PAY - INVEST - INVEST);
  });

  it('does not swallow a spend the app already categorised', async () => {
    await applyMonzoTransaction(userId, mainId, monzoOut(TAX), TZ);
    const [g] = await db.select().from(categoryGroups).where(eq(categoryGroups.userId, userId));
    const { categories } = await import('@/lib/db/schema');
    const [c] = await db
      .insert(categories)
      .values({ userId, groupId: g!.id, name: 'Shopping' })
      .returning({ id: categories.id });
    await db
      .update(transactions)
      .set({ categoryId: c!.id })
      .where(and(eq(transactions.accountId, mainId), eq(transactions.type, 'spend')));
    const r = await markBucketTransferredForUser(userId, 'tax');
    expect(r.adoptedSyncedPayment).toBe(false);
    await db.update(transactions).set({ categoryId: null }).where(eq(transactions.userId, userId));
    await db.delete(categories).where(eq(categories.id, c!.id));
  });

  it('does not link a Monzo payment to a transfer from another payday', async () => {
    await markBucketTransferredForUser(userId, 'tax');
    // A new payday replaces the state wholesale — the old transfer is history.
    await db
      .update(users)
      .set({ paydayState: { incomeTxnId: null, overrides: {}, transfers: {} } })
      .where(eq(users.id, userId));
    expect((await applyMonzoTransaction(userId, mainId, monzoOut(TAX), TZ)).outcome).toBe(
      'imported',
    );
  });
});
