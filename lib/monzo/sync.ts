import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, type Tx } from '@/lib/db/client';
import { deletedTransactions, financialAccounts, transactions, users } from '@/lib/db/schema';
import { applyBalanceEffect } from '@/lib/transactions/balance';
import { suggestCategory } from '@/lib/categories/auto-categorize';
import {
  getActiveConnection,
  listMonzoTransactions,
  MonzoAccessLapsedError,
  type MonzoTransaction,
} from './client';
import { isTrackable } from './reconcile';
import { applyPotMove, isSyncablePotMove } from './pots';
import { captureDrift } from './reconcile-account';
import { fetchWindowStart } from './window';
import { toYmd } from '@/lib/date';
import { getUserTimezone } from '@/lib/user/timezone';
import { notifyNewReviews, type ReviewCandidate } from '@/lib/push/send';

/** Why an amount that changed on Monzo's side was left alone for a human. */
export type AttentionReason = 'covered' | 'payday' | 'type-changed';

export type SyncAttention = {
  externalId: string;
  payee: string | null;
  date: string;
  /** Signed, Monzo's convention: negative = money out. */
  storedMinor: number;
  monzoMinor: number;
  reason: AttentionReason;
};

export type SyncResult = {
  imported: number;
  /** Already present and matching Monzo — the normal case inside the re-read window. */
  unchanged: number;
  /** Not trackable (a decline, a Pot move), or a row the user deleted. */
  skipped: number;
  /** Amounts brought into line with what Monzo actually settled. */
  corrected: number;
  /** Changed on Monzo's side but deliberately not auto-corrected. */
  needsAttention: SyncAttention[];
  error?: string;
};

/** Counter on `SyncResult` this transaction should land in. */
type CountedOutcome = keyof Omit<SyncResult, 'needsAttention' | 'error'>;

type Outcome =
  /** `reviewId`: a spend just imported into "Needs review", for the review pop-up. */
  | { outcome: CountedOutcome; reviewId?: string }
  | { outcome: 'needsAttention'; attention: SyncAttention };

/**
 * Monzo can take a few minutes to fully index a transaction after it settles
 * (an incoming payment can update the balance before it's queryable via the
 * API). `lastSyncedAt` must never be allowed to catch up to the true current
 * moment, or a transaction still indexing at sync time falls permanently out
 * of every future `since` window. So the stored cursor is always capped at
 * `now - SYNC_LAG_MARGIN_MS`, no matter how many times sync runs — it trails
 * real time by this margin forever, giving Monzo's indexing a permanent grace
 * window rather than a one-off lookback that a later sync can slide past.
 * Safe to repeatedly re-fetch that trailing window because dedup is by
 * `externalId` (unique constraint) — re-fetching an already-imported
 * transaction just costs a skipped lookup, never a duplicate row.
 */
const SYNC_LAG_MARGIN_MS = 10 * 60 * 1000;

/**
 * Pulls transactions for one linked account, inserting new ones and correcting
 * any whose amount Monzo has since amended.
 *
 * Never touches anything before `syncFromDate` — that's the cutoff protecting
 * everything already entered by hand. Dedup is by Monzo's own transaction id
 * (`externalId`), checked before every insert and backstopped by a DB unique
 * constraint. Every insert and every correction applies the same
 * `applyBalanceEffect` used by manual entry, in the same DB transaction as the
 * row itself, so the balance is never out of step with what's stored.
 */
export async function syncAccount(userId: string, financialAccountId: string): Promise<SyncResult> {
  const empty: SyncResult = {
    imported: 0,
    unchanged: 0,
    skipped: 0,
    corrected: 0,
    needsAttention: [],
  };

  const [account] = await db
    .select()
    .from(financialAccounts)
    .where(and(eq(financialAccounts.id, financialAccountId), eq(financialAccounts.userId, userId)))
    .limit(1);

  if (!account?.monzoAccountId || !account.bankConnectionId) {
    return { ...empty, error: 'This account is not linked to Monzo.' };
  }

  const connection = await getActiveConnection(userId);
  if (!connection || connection.status !== 'active') {
    return { ...empty, error: 'Monzo connection needs reconnecting.' };
  }

  const cursor = account.lastSyncedAt ?? new Date(account.syncFromDate ?? Date.now());
  // Read back over the settlement window as well as from the cursor, so an
  // amount Monzo amended after we imported it is seen. The cursor itself is
  // unaffected and still only moves forward.
  const since = fetchWindowStart(cursor, account.syncFromDate);
  let monzoTxns: MonzoTransaction[];
  try {
    monzoTxns = await listMonzoTransactions(connection, account.monzoAccountId, since);
  } catch (e) {
    if (e instanceof MonzoAccessLapsedError) return { ...empty, error: e.message };
    throw e;
  }

  const result: SyncResult = { ...empty, needsAttention: [] };
  // Read once for the batch rather than per transaction.
  const timeZone = await getUserTimezone(userId);

  const toReview: ReviewCandidate[] = [];
  for (const txn of monzoTxns) {
    const applied = await applyMonzoTransaction(userId, financialAccountId, txn, timeZone);
    if (applied.outcome === 'needsAttention') result.needsAttention.push(applied.attention);
    else {
      result[applied.outcome]++;
      if (applied.reviewId) toReview.push({ transactionId: applied.reviewId, monzo: txn });
    }
  }

  const safeCutoff = new Date(Date.now() - SYNC_LAG_MARGIN_MS);
  const newLastSyncedAt = safeCutoff > cursor ? safeCutoff : cursor;
  await db
    .update(financialAccounts)
    .set({ lastSyncedAt: newLastSyncedAt })
    .where(eq(financialAccounts.id, financialAccountId));

  // Best-effort: measure and record any drift from Monzo's live balance now, so
  // it surfaces immediately rather than accumulating unseen. Never blocks sync.
  await captureDrift(financialAccountId, account.monzoAccountId, connection);

  // Best-effort and self-contained: never throws, never blocks the result.
  // Only the sync that actually inserted a row gets its id, so concurrent
  // webhook syncs can't send the same pop-up twice.
  await notifyNewReviews(userId, timeZone, toReview);

  return result;
}

/**
 * Skip declined card attempts (no money moved) and Monzo-internal pot moves
 * (pot moves are handled before this runs, see `applyPotMove`)
 * (`scheme: 'uk_retail_pot'` — confirmed the exact value Monzo uses for both
 * pot deposits and withdrawals). Previously used `include_in_spending ===
 * false`, but that flag is actually "did I originate this" — false for any
 * money landing in the account that wasn't sent by the account holder (a
 * salary, a refund, a payment from someone else), which silently dropped
 * all genuine incoming transactions, not just pot moves.
 */
function shouldSkip(txn: MonzoTransaction): boolean {
  return !isTrackable(txn);
}

/**
 * Bring one Monzo transaction into the app: import it, correct it, or leave it.
 *
 * Exported so the DB-backed check can drive it with synthetic Monzo payloads
 * and no network.
 */
export async function applyMonzoTransaction(
  userId: string,
  financialAccountId: string,
  txn: MonzoTransaction,
  /** The user's zone. Resolved by the caller so a sync batch reads it once. */
  timeZone?: string,
): Promise<Outcome> {
  if (isSyncablePotMove(txn)) {
    const potDate = toYmd(new Date(txn.created), timeZone ?? (await getUserTimezone(userId)));
    const pot = await applyPotMove(userId, financialAccountId, txn, potDate);
    return { outcome: pot.outcome };
  }
  if (shouldSkip(txn)) return { outcome: 'skipped' };

  const type: 'spend' | 'income' = txn.amount < 0 ? 'spend' : 'income';
  const amountMinor = Math.abs(txn.amount);
  const payee = txn.merchant?.name || txn.description || null;
  // Monzo stamps `created` in UTC. Slicing the first ten characters off it
  // filed a purchase made at 8am in Tokyo under the previous day — the same
  // coffee showing up on the wrong date in the app and the Monzo app.
  const date = toYmd(new Date(txn.created), timeZone ?? (await getUserTimezone(userId)));

  try {
    return await db.transaction(async (tx): Promise<Outcome> => {
      const [existing] = await tx
        .select({
          id: transactions.id,
          type: transactions.type,
          amountMinor: transactions.amountMinor,
          date: transactions.date,
          payee: transactions.payee,
          coveredFromAccountId: transactions.coveredFromAccountId,
          coverTransferId: transactions.coverTransferId,
        })
        .from(transactions)
        .where(
          and(eq(transactions.accountId, financialAccountId), eq(transactions.externalId, txn.id)),
        )
        .limit(1)
        // Locked because one settlement fires several webhooks and each runs a
        // full sync. Unlocked, every sync read the old amount and applied the
        // same correction (2026-10-07: 4p off the balance for a 1p settle).
        // Locked, the next sync waits, re-reads the corrected row and leaves it.
        .for('update');

      if (existing) {
        return reconcileExisting(tx, userId, financialAccountId, existing, {
          externalId: txn.id,
          type,
          amountMinor,
          payee,
        });
      }

      // The user deleted this one. Soft delete moves the row out of
      // `transactions` into the archive, so the dedup check above can't see it
      // and would happily import it again — invisible while the fetch window
      // was ten minutes wide, a week-long resurrection now that it isn't.
      const [archived] = await tx
        .select({ id: deletedTransactions.id })
        .from(deletedTransactions)
        .where(
          and(
            eq(deletedTransactions.userId, userId),
            sql`${deletedTransactions.payload}->>'externalId' = ${txn.id}`,
            sql`${deletedTransactions.payload}->>'accountId' = ${financialAccountId}`,
          ),
        )
        .limit(1);
      if (archived) return { outcome: 'skipped' };

      // Only a payment to a person or account can be a payday transfer. A card
      // purchase that happens to match a bucket to the penny must import as the
      // spend it is, or it would vanish into a pot transfer.
      if (type === 'spend' && !txn.merchant) {
        const linked = await linkSyncedSpendToPaydayTransfer(tx, userId, financialAccountId, {
          externalId: txn.id,
          amountMinor,
        });
        if (linked) return { outcome: 'unchanged' };
      }

      let categoryId: string | null = null;
      let needsReview = false;
      if (type === 'spend') {
        needsReview = true;
        if (payee) {
          const suggestion = await suggestCategory(userId, payee);
          if (suggestion) {
            categoryId = suggestion;
            needsReview = false;
          }
        }
      }

      const [inserted] = await tx
        .insert(transactions)
        .values({
          userId,
          type,
          accountId: financialAccountId,
          categoryId,
          amountMinor,
          date,
          payee,
          source: 'monzo',
          externalId: txn.id,
          needsReview,
        })
        .returning({ id: transactions.id });
      await applyBalanceEffect(
        tx,
        { type, accountId: financialAccountId, transferAccountId: null, amountMinor },
        1,
      );
      return { outcome: 'imported', reviewId: needsReview ? inserted?.id : undefined };
    });
  } catch {
    // Unique constraint on (accountId, externalId) — a concurrent sync beat
    // us to this exact transaction. Treat as already-imported, not an error.
    return { outcome: 'skipped' };
  }
}

/**
 * "Mark paid" was tapped before Monzo reported the payment, so the payday flow
 * already holds this money as a transfer out of this account. Importing it as a
 * spend too would take it off the balance twice (seen live 2026-10-02). Instead
 * the transfer takes Monzo's id, so it is that payment from now on: dedup and
 * Check vs Monzo both find it, and undoing it turns it back into a spend rather
 * than deleting it (`releasePaydayTransfer`).
 *
 * Only the current payday's own unlinked transfers are candidates, and only on
 * an exact amount from the same account. No date check: the money can leave
 * the day before it is marked paid, and the candidates are already limited to
 * this cycle's transfers.
 * No balance effect: the transfer already moved it.
 */
async function linkSyncedSpendToPaydayTransfer(
  tx: Tx,
  userId: string,
  accountId: string,
  monzo: { externalId: string; amountMinor: number },
): Promise<boolean> {
  const [owner] = await tx
    .select({ paydayState: users.paydayState })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const ids = Object.values(owner?.paydayState?.transfers ?? {}).filter(
    (id): id is string => Boolean(id),
  );
  if (ids.length === 0) return false;

  const [match] = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        inArray(transactions.id, ids),
        eq(transactions.type, 'transfer'),
        eq(transactions.accountId, accountId),
        eq(transactions.amountMinor, monzo.amountMinor),
        isNull(transactions.externalId),
      ),
    )
    .limit(1);
  if (!match) return false;

  await tx
    .update(transactions)
    .set({ externalId: monzo.externalId, source: 'monzo' })
    .where(eq(transactions.id, match.id));
  return true;
}

type ExistingRow = {
  id: string;
  type: 'spend' | 'income' | 'transfer' | 'adjustment';
  amountMinor: number;
  date: string;
  payee: string | null;
  coveredFromAccountId: string | null;
  coverTransferId: string | null;
};

/**
 * A transaction we already hold, which Monzo may since have amended.
 *
 * **Every balance effect here, and what triggers it.** Only one branch moves
 * money: an amount-only change on an ordinary synced row, triggered by Monzo
 * settling a card payment at a different figure from the authorisation. It
 * reverses the stored effect and applies the new one inside the caller's
 * transaction, so the row and the balance can never disagree. Every other
 * branch returns without touching a balance.
 *
 * The three refusals are deliberate. Correcting any of them needs a second
 * write somewhere else, and a half-done pair is worse than a flagged gap:
 *   - **covered** — the paired cover transfer's amount is dictated by the
 *     spend, and the app rebuilds that pair rather than patching it
 *     (`lib/transactions/actions.ts`). Changing the spend alone leaves the
 *     transfer, and both account balances, wrong.
 *   - **payday** — this row is the income the current cycle was adopted from.
 *     `users.lastPaydayAmountMinor` was copied off it and drives the payday
 *     split and Play money, so silently changing the row desyncs the pot.
 *   - **type-changed** — a sign flip (a spend fully refunded) means the row's
 *     category and review state no longer describe it. Not an amount fix.
 */
async function reconcileExisting(
  tx: Tx,
  userId: string,
  accountId: string,
  row: ExistingRow,
  monzo: { externalId: string; type: 'spend' | 'income'; amountMinor: number; payee: string | null },
): Promise<Outcome> {
  if (row.type === monzo.type && row.amountMinor === monzo.amountMinor) {
    return { outcome: 'unchanged' };
  }

  const signed = (type: string, amount: number) => (type === 'spend' ? -amount : amount);
  const flag = (reason: AttentionReason): Outcome => ({
    outcome: 'needsAttention',
    attention: {
      externalId: monzo.externalId,
      payee: row.payee ?? monzo.payee,
      date: row.date,
      storedMinor: signed(row.type, row.amountMinor),
      monzoMinor: signed(monzo.type, monzo.amountMinor),
      reason,
    },
  });

  // A payday transfer that is this Monzo payment (see
  // `linkSyncedSpendToPaydayTransfer` and `markBucketTransferredForUser`).
  // Money out either way, so same amount means nothing has changed. A changed
  // amount would desync the payday split the transfer was made from.
  if (row.type === 'transfer' && monzo.type === 'spend') {
    return row.amountMinor === monzo.amountMinor ? { outcome: 'unchanged' } : flag('payday');
  }

  if (row.coverTransferId || row.coveredFromAccountId) return flag('covered');

  const [owner] = await tx
    .select({ paydayState: users.paydayState })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (owner?.paydayState?.incomeTxnId === row.id) return flag('payday');

  // A synced row is only ever spend or income. Anything else reached here by a
  // route nobody designed, and `applyBalanceEffect` would silently no-op on a
  // transfer with no counterparty rather than reverse it.
  if (row.type !== monzo.type || (row.type !== 'spend' && row.type !== 'income')) {
    return flag('type-changed');
  }

  await applyBalanceEffect(
    tx,
    { type: row.type, accountId, transferAccountId: null, amountMinor: row.amountMinor },
    -1,
  );
  await applyBalanceEffect(
    tx,
    { type: monzo.type, accountId, transferAccountId: null, amountMinor: monzo.amountMinor },
    1,
  );
  await tx
    .update(transactions)
    .set({ amountMinor: monzo.amountMinor })
    .where(eq(transactions.id, row.id));

  return { outcome: 'corrected' };
}
