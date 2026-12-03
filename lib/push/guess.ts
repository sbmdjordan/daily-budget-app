import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import * as z from 'zod/v4';
import { and, asc, desc, eq, gte, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { categories, categoryGroups, transactions } from '@/lib/db/schema';
import { shiftYmd, todayYmd } from '@/lib/date';

/**
 * Guesses for "what was this spend?", best first, for the review pop-up.
 *
 * Three sources, in this order of trust:
 *   1. **This payee's history** — what the user actually chose for this exact
 *      payee before. Only human choices count (same rule as
 *      `suggestCategory`), so an unconfirmed guess never feeds the next one.
 *      A payee with a strong history never reaches here: sync has already
 *      auto-categorised it. This catches the weaker cases.
 *   2. **The AI's reading** of the payee name, Monzo's category, the time of
 *      day and the shop's currency. This is what makes a foreign-language name
 *      usable, and it also writes the plain-English hint.
 *   3. **The user's most-used categories lately** — the fallback.
 *
 * Never writes anything. Never throws: a failed AI call just drops source 2.
 */

import { rankGuesses } from './rank';
export { MAX_GUESSES, rankGuesses } from './rank';

const POPULAR_WINDOW_DAYS = 90;

export type CategoryOption = { id: string; name: string; groupName: string };

export type GuessInput = {
  payee: string | null;
  description: string | null;
  monzoCategory: string | null;
  /** Signed minor units in the shop's currency, when it differs from the account's. */
  localAmountMinor: number | null;
  localCurrency: string | null;
  amountMinor: number;
  /** When the purchase happened, already in the user's zone, e.g. "Tue 13:05". */
  localTimeLabel: string | null;
};

export type GuessResult = { hint: string | null; categoryIds: string[] };

/** Spend categories the user can file to: not archived, not a hidden transfer tag. */
export async function spendCategoryOptions(userId: string): Promise<CategoryOption[]> {
  return db
    .select({ id: categories.id, name: categories.name, groupName: categoryGroups.name })
    .from(categories)
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .where(
      and(
        eq(categories.userId, userId),
        eq(categories.archived, false),
        eq(categories.hideFromBudget, false),
      ),
    )
    .orderBy(asc(categoryGroups.sortOrder), asc(categories.sortOrder));
}

const humanChosen = or(
  eq(transactions.source, 'manual'),
  eq(transactions.humanReviewed, true),
);

/** Category ids by how often the user chose them for spends lately, most first. */
export async function popularCategoryIds(userId: string, timeZone: string): Promise<string[]> {
  return (await popularCategoryCounts(userId, timeZone)).map((r) => r.id);
}

async function popularCategoryCounts(
  userId: string,
  timeZone: string,
): Promise<{ id: string; n: number }[]> {
  const since = shiftYmd(todayYmd(timeZone), -POPULAR_WINDOW_DAYS);
  const rows = await db
    .select({ categoryId: transactions.categoryId, n: sql<number>`count(*)::int` })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, 'spend'),
        gte(transactions.date, since),
        humanChosen,
      ),
    )
    .groupBy(transactions.categoryId)
    .orderBy(desc(sql`count(*)`));
  return rows.flatMap((r) => (r.categoryId ? [{ id: r.categoryId, n: r.n }] : []));
}

async function payeeHistoryIds(userId: string, payee: string): Promise<string[]> {
  const rows = await db
    .select({ categoryId: transactions.categoryId, n: sql<number>`count(*)::int` })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, 'spend'),
        eq(transactions.payee, payee),
        humanChosen,
      ),
    )
    .groupBy(transactions.categoryId)
    .orderBy(desc(sql`count(*)`));
  return rows.map((r) => r.categoryId).filter((id): id is string => Boolean(id));
}

/**
 * Model is an env var so it can be changed without a deploy. Opus 5.5 at low
 * effort: roughly a cent a transaction (estimate).
 */
const MODEL = process.env.REVIEW_GUESS_MODEL || 'claude-opus-5-5';

const SYSTEM = `You help someone categorise a card payment in their personal budget app, so they can confirm it with one tap from a phone notification.

You get the payee as the bank reported it (often a raw, abbreviated or non-English merchant name), the bank's own rough category, the local time, the amount, and the person's list of budget categories with how often they used each recently.

Return:
- hint: a short plain-English line saying what the place is, at most 45 characters, e.g. "GS25 · convenience store" or "Kimbap Cheonguk · Korean snack bar". Translate or romanise non-English names. If you genuinely cannot tell, give your best reading of the name alone.
- ranked: up to 4 category ids, most likely first. Weigh the kind of place, time of day (a cafe on a weekday morning or afternoon is more likely a working session than a social drink; a midday or evening restaurant is likely a meal) and the person's habits. Only use ids from the list.`;

async function aiGuess(
  input: GuessInput,
  options: CategoryOption[],
  popularity: Map<string, number>,
): Promise<{ hint: string | null; ids: string[] } | null> {
  if (!process.env.ANTHROPIC_API_KEY || options.length === 0) return null;

  // Short stable ids keep the schema small and avoid duplicate-name ambiguity.
  const keyed = options.map((c, i) => ({ key: `c${i + 1}`, ...c }));
  const keys = keyed.map((k) => k.key) as [string, ...string[]];
  const Schema = z.object({
    hint: z.string(),
    ranked: z.array(z.enum(keys)),
  });

  const facts = {
    payee: input.payee,
    bank_description: input.description,
    bank_category: input.monzoCategory,
    local_time: input.localTimeLabel,
    amount: input.localCurrency
      ? `${Math.abs(input.localAmountMinor ?? 0)} minor units of ${input.localCurrency}`
      : `${input.amountMinor} pence GBP`,
    categories: keyed.map((k) => ({
      id: k.key,
      name: k.name,
      group: k.groupName,
      times_used_last_90_days: popularity.get(k.id) ?? 0,
    })),
  };

  try {
    const client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY.trim(),
      timeout: 20_000,
      maxRetries: 1,
    });
    const res = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(Schema) },
      system: SYSTEM,
      messages: [{ role: 'user', content: JSON.stringify(facts) }],
    });
    if (res.stop_reason === 'refusal' || !res.parsed_output) return null;
    const byKey = new Map(keyed.map((k) => [k.key, k.id]));
    const hint = res.parsed_output.hint.trim().slice(0, 60) || null;
    return {
      hint,
      ids: res.parsed_output.ranked
        .map((k) => byKey.get(k))
        .filter((id): id is string => Boolean(id)),
    };
  } catch (e) {
    console.error('Review guess AI call failed:', e);
    return null;
  }
}

export async function guessCategories(
  userId: string,
  timeZone: string,
  input: GuessInput,
): Promise<GuessResult> {
  const [options, counts, history] = await Promise.all([
    spendCategoryOptions(userId),
    popularCategoryCounts(userId, timeZone),
    input.payee ? payeeHistoryIds(userId, input.payee) : Promise.resolve([]),
  ]);
  const popular = counts.map((r) => r.id);
  const ai = await aiGuess(input, options, new Map(counts.map((r) => [r.id, r.n])));

  return {
    hint: ai?.hint ?? null,
    categoryIds: rankGuesses({
      history,
      ai: ai?.ids ?? [],
      popular,
      valid: new Set(options.map((o) => o.id)),
    }),
  };
}
