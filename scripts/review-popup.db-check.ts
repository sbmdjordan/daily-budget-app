/**
 * Review pop-ups, against the DEV branch: sync hands back the id of a spend
 * that needs review (and only once), and the one-tap save files exactly that
 * spend under exactly that category — refusing anything that is not the
 * user's own live spend category, and never moving a balance.
 *
 * Opt-in only — `npm test` never runs it:
 *   npx vitest run --config scripts/vitest.db-check.config.ts
 */
import { config } from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';

config({ path: '.env.local' });

const HOST = (process.env.DATABASE_URL ?? '').match(/@([^/]*)/)?.[1] ?? '';
if (!HOST.includes(process.env.DEV_DB_HOST || '(DEV_DB_HOST not set)')) {
  throw new Error(`Refusing to run — expected the Neon dev branch, got "${HOST}"`);
}
// Never call the paid API or a real push service from a test.
delete process.env.ANTHROPIC_API_KEY;
delete process.env.VAPID_PRIVATE_KEY;

const { db } = await import('@/lib/db/client');
const { categories, categoryGroups, financialAccounts, transactions, users } = await import(
  '@/lib/db/schema'
);
const { applyMonzoTransaction } = await import('@/lib/monzo/sync');
const { fileSpend, nextToReview } = await import('@/lib/push/review');
const { notifyNewReviews } = await import('@/lib/push/send');

const START = 100000;
const userIds: string[] = [];
let userId = '';
let accountId = '';
const cat: Record<string, string> = {};
let otherUsersCategory = '';

function monzoTxn(id: string, amount: number, merchant = 'GS25') {
  return {
    id,
    amount,
    created: '2026-11-11T05:05:00.000Z',
    description: merchant,
    merchant: { name: merchant },
    category: 'groceries',
    local_amount: -6000,
    local_currency: 'KRW',
    decline_reason: null,
    scheme: 'mastercard',
  } as unknown as Parameters<typeof applyMonzoTransaction>[2];
}

async function row(externalId: string) {
  const [r] = await db.select().from(transactions).where(eq(transactions.externalId, externalId));
  return r!;
}

async function balance(): Promise<number> {
  const [a] = await db
    .select({ b: financialAccounts.balanceMinor })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, accountId));
  return a!.b;
}

async function makeUser(tag: string) {
  const [u] = await db
    .insert(users)
    .values({ email: `review-popup-${tag}-${Date.now()}@example.invalid` })
    .returning({ id: users.id });
  userIds.push(u!.id);
  const [g] = await db
    .insert(categoryGroups)
    .values({ userId: u!.id, name: 'Food' })
    .returning({ id: categoryGroups.id });
  return { id: u!.id, groupId: g!.id };
}

beforeAll(async () => {
  const me = await makeUser('me');
  userId = me.id;
  const [acct] = await db
    .insert(financialAccounts)
    .values({ userId, name: 'Monzo', type: 'checking' as const, balanceMinor: START })
    .returning({ id: financialAccounts.id });
  accountId = acct!.id;

  for (const [key, values] of Object.entries({
    meals: { name: 'Meals' },
    groceries: { name: 'Groceries' },
    archived: { name: 'Old', archived: true },
    hidden: { name: 'Transfer tag', hideFromBudget: true },
  })) {
    const [c] = await db
      .insert(categories)
      .values({ userId, groupId: me.groupId, ...values })
      .returning({ id: categories.id });
    cat[key] = c!.id;
  }

  const other = await makeUser('other');
  const [oc] = await db
    .insert(categories)
    .values({ userId: other.id, groupId: other.groupId, name: 'Theirs' })
    .returning({ id: categories.id });
  otherUsersCategory = oc!.id;
});

afterAll(async () => {
  if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
});

describe('review pop-up (dev DB)', () => {
  it('sync returns the id of a new spend it could not categorise, once', async () => {
    const first = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_r1', -340));
    expect(first.outcome).toBe('imported');
    const r = await row('tx_r1');
    expect('reviewId' in first && first.reviewId).toBe(r.id);
    expect(r.needsReview).toBe(true);

    // A second webhook re-reading the same payment must not produce a second pop-up.
    const again = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_r1', -340));
    expect(again.outcome).toBe('unchanged');
    expect('reviewId' in again ? again.reviewId : undefined).toBeUndefined();
  });

  it('does not ask about income', async () => {
    const inc = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_in', 5000, 'Refund'));
    expect(inc.outcome).toBe('imported');
    expect('reviewId' in inc ? inc.reviewId : undefined).toBeUndefined();
  });

  it('refuses another user’s category, an archived one, and a hidden transfer tag', async () => {
    const r = await row('tx_r1');
    for (const bad of [otherUsersCategory, cat.archived!, cat.hidden!]) {
      expect(await fileSpend(userId, r.id, bad)).toBe(false);
    }
    const after = await row('tx_r1');
    expect(after.categoryId).toBeNull();
    expect(after.needsReview).toBe(true);
  });

  it('refuses when the transaction belongs to someone else', async () => {
    const r = await row('tx_r1');
    expect(await fileSpend(userIds[1]!, r.id, cat.meals!)).toBe(false);
    expect((await row('tx_r1')).needsReview).toBe(true);
  });

  it('refuses to put a category on income', async () => {
    const inc = await row('tx_in');
    expect(await fileSpend(userId, inc.id, cat.meals!)).toBe(false);
  });

  it('files the spend as a human choice and leaves the balance alone', async () => {
    const before = await balance();
    const r = await row('tx_r1');
    expect(await nextToReview(userId)).toBe(r.id);
    expect(await fileSpend(userId, r.id, cat.groceries!)).toBe(true);
    const after = await row('tx_r1');
    expect(after.categoryId).toBe(cat.groceries);
    expect(after.needsReview).toBe(false);
    expect(after.humanReviewed).toBe(true);
    expect(after.amountMinor).toBe(340);
    expect(await balance()).toBe(before);
    expect(await nextToReview(userId)).toBeNull();
  });

  it('three taps for one payee and the fourth payment files itself', async () => {
    for (const id of ['tx_r2', 'tx_r3']) {
      const out = await applyMonzoTransaction(userId, accountId, monzoTxn(id, -500));
      expect('reviewId' in out && out.reviewId).toBeTruthy();
      expect(await fileSpend(userId, (await row(id)).id, cat.groceries!)).toBe(true);
    }
    const fourth = await applyMonzoTransaction(userId, accountId, monzoTxn('tx_r4', -700));
    expect(fourth.outcome).toBe('imported');
    expect('reviewId' in fourth ? fourth.reviewId : undefined).toBeUndefined();
    expect((await row('tx_r4')).categoryId).toBe(cat.groceries);
  });

  it('sending pop-ups with nothing configured is a silent no-op', async () => {
    await applyMonzoTransaction(userId, accountId, monzoTxn('tx_r5', -900, 'Unknown Place'));
    const r = await row('tx_r5');
    await expect(
      notifyNewReviews(userId, 'Asia/Tokyo', [
        { transactionId: r.id, monzo: monzoTxn('tx_r5', -900, 'Unknown Place') },
      ]),
    ).resolves.toBeUndefined();
    expect((await row('tx_r5')).needsReview).toBe(true);
  });
});
