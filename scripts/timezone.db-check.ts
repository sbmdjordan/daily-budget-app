/**
 * Dates follow the user's time zone, against the DEV branch.
 *
 * The bug: a user in Tokyo (UTC+9) logged a transaction that appeared in
 * their history under yesterday. Every date in the
 * app was derived in UTC, so anything between local midnight and 9am — and
 * every Monzo purchase made in that window — was filed a day early.
 *
 * These drive the real write paths against real Postgres, because the failure
 * was never in the arithmetic. It was in which zone the arithmetic ran in, and
 * only the stored row shows that.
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
const { adoptPaydayForUser } = await import('@/lib/budget/payday-mutations');
const { getUserTimezone } = await import('@/lib/user/timezone');
const { toYmd } = await import('@/lib/date');

const TOKYO = 'Asia/Tokyo'; // UTC+9
const NEW_YORK = 'America/New_York'; // UTC-4 in September

let userId = '';
let accountId = '';

/** A Monzo payload, trimmed to the fields sync reads. `created` is always UTC. */
function monzoTxn(id: string, amount: number, created: string) {
  return {
    id,
    amount,
    created,
    description: 'PAUL BASSETT',
    merchant: { name: 'Paul Bassett' },
    decline_reason: null,
    scheme: 'mastercard',
  } as unknown as Parameters<typeof applyMonzoTransaction>[2];
}

async function setZone(timeZone: string) {
  await db.update(users).set({ timezone: timeZone }).where(eq(users.id, userId));
}

async function dateOf(externalId: string): Promise<string | undefined> {
  const [r] = await db
    .select({ date: transactions.date })
    .from(transactions)
    .where(eq(transactions.externalId, externalId))
    .limit(1);
  return r?.date;
}

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({
      email: `timezone-check-${Date.now()}@example.invalid`,
      investPercent: 0,
      givePercent: 0,
      selfInvestPercent: 0,
    })
    .returning({ id: users.id });
  userId = u!.id;

  const [acct] = await db
    .insert(financialAccounts)
    .values({ userId, name: 'Current', type: 'checking' as const, balanceMinor: 100000 })
    .returning({ id: financialAccounts.id });
  accountId = acct!.id;
  await db.update(users).set({ mainAccountId: accountId }).where(eq(users.id, userId));

  const [grp] = await db
    .insert(categoryGroups)
    .values({ userId, name: 'Everything' })
    .returning({ id: categoryGroups.id });
  await db
    .insert(categories)
    .values({ userId, groupId: grp!.id, name: 'Coffee', defaultAmountMinor: 20000 });
});

afterAll(async () => {
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

describe('the stored zone', () => {
  it('is Europe/London until something says otherwise', async () => {
    expect(await getUserTimezone(userId)).toBe('Europe/London');
  });

  // An unusable value in this column would throw from inside every budget
  // query at once, so reads have to survive one rather than propagate it.
  it('falls back rather than throwing when the column holds nonsense', async () => {
    await db.update(users).set({ timezone: 'Mars/Olympus_Mons' }).where(eq(users.id, userId));
    expect(await getUserTimezone(userId)).toBe('Europe/London');
    await setZone(TOKYO);
    expect(await getUserTimezone(userId)).toBe(TOKYO);
  });
});

describe('a Monzo purchase made before 9am in Tokyo', () => {
  // 08:30 on 22 September in Tokyo is 23:30 on the 21st in UTC. Slicing the
  // date off Monzo's `created` put the coffee on the 21st.
  const CREATED = '2026-09-21T23:30:00.000Z';

  it('is stored on the day it was actually made', async () => {
    await setZone(TOKYO);
    const applied = await applyMonzoTransaction(userId, accountId, monzoTxn('tz-tokyo', -450, CREATED));
    expect(applied.outcome).toBe('imported');
    expect(await dateOf('tz-tokyo')).toBe('2026-09-22');
  });

  it('is what UTC would have got wrong, not a difference the test invented', () => {
    expect(CREATED.slice(0, 10)).toBe('2026-09-21');
    expect(toYmd(new Date(CREATED), TOKYO)).toBe('2026-09-22');
  });

  // The same failure mirrored, so the fix is a zone conversion and not an
  // offset that happens to suit Tokyo.
  it('files a late-evening New York purchase on that evening, not the next day', async () => {
    await setZone(NEW_YORK);
    const created = '2026-09-23T01:15:00.000Z'; // 21:15 on the 22nd in New York
    const applied = await applyMonzoTransaction(userId, accountId, monzoTxn('tz-ny', -1200, created));
    expect(applied.outcome).toBe('imported');
    expect(await dateOf('tz-ny')).toBe('2026-09-22');
    expect(created.slice(0, 10)).toBe('2026-09-23'); // what it used to store
  });
});

describe('adopting a payday', () => {
  // `users.lastPaydayAt` is a timestamp holding a calendar day. The cycle
  // start is read back out of it, so if the round trip loses a day the Play
  // window starts on the wrong date and pulls in the wrong spend.
  it('reads the cycle start back as the transaction\'s own date', async () => {
    for (const timeZone of [TOKYO, NEW_YORK, 'Europe/London']) {
      await setZone(timeZone);
      const [txn] = await db
        .insert(transactions)
        .values({
          userId,
          type: 'income' as const,
          accountId,
          amountMinor: 300000,
          date: '2026-09-15',
          payee: 'Salary',
        })
        .returning({ id: transactions.id });

      await adoptPaydayForUser(userId, txn!.id);

      const [u] = await db
        .select({ lastPaydayAt: users.lastPaydayAt })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      expect(toYmd(u!.lastPaydayAt!, timeZone)).toBe('2026-09-15');
    }
  });
});
