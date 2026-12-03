/**
 * One-off live check of the AI guesser (paid: ~1p per case). Skipped unless
 * RUN_LIVE_GUESS=1, so the normal DB-check run never calls the API.
 *   $env:RUN_LIVE_GUESS='1'; npx vitest run --config scripts/vitest.db-check.config.ts scripts/guess-live.db-check.ts
 */
import { config } from 'dotenv';
import { afterAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

config({ path: '.env.local' });
const live = process.env.RUN_LIVE_GUESS === '1';

const HOST = (process.env.DATABASE_URL ?? '').match(/@([^/]*)/)?.[1] ?? '';
if (live && !HOST.includes(process.env.DEV_DB_HOST || '(DEV_DB_HOST not set)')) throw new Error('Refusing: not the dev branch');

describe.skipIf(!live)('AI guesser, live', () => {
  let userId = '';
  afterAll(async () => {
    const { db } = await import('@/lib/db/client');
    const { users } = await import('@/lib/db/schema');
    if (userId) await db.delete(users).where(eq(users.id, userId));
  });

  it('reads Korean payees sensibly', async () => {
    const { db } = await import('@/lib/db/client');
    const { users, categoryGroups, categories } = await import('@/lib/db/schema');
    const { guessCategories } = await import('@/lib/push/guess');
    const [u] = await db
      .insert(users)
      .values({ email: `guess-live-${Date.now()}@example.invalid` })
      .returning({ id: users.id });
    userId = u!.id;
    const [g] = await db.insert(categoryGroups).values({ userId, name: 'Everyday' }).returning();
    const names = ['Meals', 'Groceries', 'Toiletries', 'Other Food & Drink', 'Working Cafe Fees', 'Transport', 'Rent'];
    const rows = await db
      .insert(categories)
      .values(names.map((name, i) => ({ userId, groupId: g!.id, name, sortOrder: i })))
      .returning({ id: categories.id, name: categories.name });
    const nameOf = new Map(rows.map((r) => [r.id, r.name]));

    const cases = [
      { payee: '지에스25', cat: 'groceries', krw: -6400, when: 'Tue 21:40' },
      { payee: '스타벅스', cat: 'eating_out', krw: -5300, when: 'Wed 10:15' },
      { payee: '올리브영', cat: 'shopping', krw: -18900, when: 'Sat 15:02' },
    ];
    for (const c of cases) {
      const out = await guessCategories(userId, 'Asia/Tokyo', {
        payee: c.payee,
        description: c.payee,
        monzoCategory: c.cat,
        localAmountMinor: c.krw,
        localCurrency: 'KRW',
        amountMinor: Math.round(Math.abs(c.krw) / 17.5),
        localTimeLabel: c.when,
      });
      const line = `${c.payee} -> ${out.hint} | ${out.categoryIds.map((id) => nameOf.get(id)).join(', ')}\n`;
      if (process.env.GUESS_LIVE_OUT) (await import('node:fs')).appendFileSync(process.env.GUESS_LIVE_OUT, line);
      expect(out.hint).toBeTruthy();
    }
  });
});
