/**
 * How far back each sync re-reads Monzo, on top of its own cursor.
 *
 * Pure and DB-free so `npm test` can cover it — `sync.ts` can't be imported in
 * a unit test because `lib/db/client.ts` throws without `DATABASE_URL`.
 *
 * **Why a re-read window exists at all.** A card payment is authorised at one
 * amount and settles at another a day or two later: fuel, taxis, tips, and
 * anything in a foreign currency. Monzo amends the transaction *in place*,
 * keeping the same id, so the only way to learn the real figure is to ask for
 * that transaction again. `lastSyncedAt` trails real time by ten minutes and
 * Monzo's `since` filters on when a transaction was **created**, so a purchase
 * made on Thursday that settles on Saturday sits far behind the cursor and is
 * never requested again. The app kept the authorisation figure for good, and
 * the balance stayed wrong by the difference, often by a few pence.
 *
 * Seven days because settlement is a one-to-three day affair in practice and
 * the window costs one API call either way. Re-reading is safe: dedup is by
 * `externalId`, so an unchanged transaction is recognised and left alone.
 */
export const SETTLEMENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Where this sync should start reading from.
 *
 * The **cursor** (`lastSyncedAt`) still governs how far back we're willing to
 * go for *new* transactions and is unchanged by this — it only ever moves
 * forward, and still trails real time so an unindexed transaction can't fall
 * out of every future window (2026-07-09). This widens the *fetch* only.
 *
 * `syncFromDate` is a hard floor and the reason this isn't just a `Math.min`.
 * It's the cutoff the user picked at link time, and everything before it is
 * hand-entered. Reading past it would re-import transactions the app
 * deliberately never owned and double-count them against rows already there.
 */
export function fetchWindowStart(
  cursor: Date,
  syncFromDate: string | null,
  now: number = Date.now(),
): Date {
  const settlementStart = now - SETTLEMENT_WINDOW_MS;
  let start = Math.min(cursor.getTime(), settlementStart);

  if (syncFromDate) {
    const floor = Date.parse(`${syncFromDate}T00:00:00.000Z`);
    if (!Number.isNaN(floor) && start < floor) start = floor;
  }

  return new Date(start);
}
