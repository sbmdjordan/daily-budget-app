import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { db, type Tx } from '@/lib/db/client';
import { deletedTransactions, financialAccounts, transactions } from '@/lib/db/schema';
import { applyBalanceEffect } from '@/lib/transactions/balance';
import { getActiveConnection, listPots, type MonzoTransaction } from './client';
import { isDecline, isPotMove } from './reconcile';

/**
 * Money moving between a Monzo Pot and the current account, either way.
 *
 * Sync used to skip every pot move, which was right while pots were invisible
 * to the app. They aren't any more: each pot is an app account, and a move is a
 * transfer between two of them. Recording it by hand was the only way, so the
 * balances drifted whenever it was forgotten.
 *
 * Both directions are recorded, never just one: money passed through a pot (in
 * and straight back out) would otherwise land on the current account only once.
 * A deposit that payday "Mark transferred" already recorded is adopted rather
 * than doubled, in either order (see `markBucketTransferredForUser`).
 */

/** Hand-logged transfers are adopted if their date is within this many days. */
const ADOPT_WINDOW_DAYS = 7;

export function isSyncablePotMove(txn: MonzoTransaction): boolean {
  return isPotMove(txn) && !isDecline(txn) && txn.amount !== 0;
}

/** Monzo puts the pot id in `metadata.pot_id`, and in `description` for pot moves. */
export function potIdOf(txn: Pick<MonzoTransaction, 'metadata' | 'description'>): string | null {
  const fromMeta = txn.metadata?.pot_id;
  if (fromMeta) return fromMeta;
  return txn.description?.startsWith('pot_') ? txn.description : null;
}

const UNMATCHED = new Map<string, number>();
const UNMATCHED_TTL_MS = 30 * 60 * 1000;

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Which app account is this Monzo pot? Stored id first; otherwise match the
 * pot's name to exactly one app account name and remember it. Several accounts
 * with the same name, or none, means unmatched: nothing is guessed.
 *
 * Network is touched only on the first sighting of a pot.
 */
export async function resolvePotAccount(
  userId: string,
  mainAccountId: string,
  potId: string,
): Promise<{ id: string; name: string } | null> {
  const accounts = await db
    .select({
      id: financialAccounts.id,
      name: financialAccounts.name,
      monzoPotId: financialAccounts.monzoPotId,
      monzoAccountId: financialAccounts.monzoAccountId,
    })
    .from(financialAccounts)
    .where(and(eq(financialAccounts.userId, userId), eq(financialAccounts.archived, false)));

  const linked = accounts.find((a) => a.monzoPotId === potId && a.id !== mainAccountId);
  if (linked) return { id: linked.id, name: linked.name };

  const main = accounts.find((a) => a.id === mainAccountId);
  const connection = await getActiveConnection(userId);
  if (!main?.monzoAccountId || !connection || connection.status !== 'active') return null;

  // A pot that matched nothing is not looked up again for a while: webhooks
  // re-read a week of transactions, and each would repeat the call.
  const missedAt = UNMATCHED.get(potId);
  if (missedAt && Date.now() - missedAt < UNMATCHED_TTL_MS) return null;
  UNMATCHED.set(potId, Date.now());

  const pots = await listPots(connection, main.monzoAccountId);
  const pot = pots?.find((p) => p.id === potId);
  if (!pot) return null;

  const matches = accounts.filter(
    (a) => a.id !== mainAccountId && !a.monzoPotId && norm(a.name) === norm(pot.name),
  );
  if (matches.length !== 1) return null;
  UNMATCHED.delete(potId);

  await db
    .update(financialAccounts)
    .set({ monzoPotId: potId })
    .where(and(eq(financialAccounts.id, matches[0]!.id), eq(financialAccounts.userId, userId)));
  return { id: matches[0]!.id, name: matches[0]!.name };
}

export type PotOutcome =
  { outcome: 'imported' | 'unchanged' | 'skipped' };

/**
 * Record one pot move as a transfer between the pot and the current account:
 * out of the pot when Monzo's amount is positive, into it when negative.
 *
 * **Every balance effect, and what triggers it.**
 *   - Fresh move: one transfer row, source account −, destination +. Same
 *     effect the user got by hand-logging it.
 *   - A matching hand-logged transfer already exists (same pot, same direction,
 *     same amount, unlinked, within a week): it takes Monzo's id and nothing
 *     else changes.
 *     No balance effect, so it can never be counted twice. This also adopts the
 *     transfer the app writes for "Covered from another account".
 *   - Already imported, or deleted by the user: nothing.
 *   - Pot not matched to an app account: nothing, and it is reported.
 */
export async function applyPotMove(
  userId: string,
  mainAccountId: string,
  txn: MonzoTransaction,
  date: string,
): Promise<PotOutcome> {
  const potId = potIdOf(txn);
  if (!potId) return { outcome: 'skipped' };

  const pot = await resolvePotAccount(userId, mainAccountId, potId);
  if (!pot) return { outcome: 'skipped' };

  // Monzo's sign is the current account's: positive = money came IN from the pot.
  const amountMinor = Math.abs(txn.amount);
  const fromId = txn.amount > 0 ? pot.id : mainAccountId;
  const toId = txn.amount > 0 ? mainAccountId : pot.id;

  try {
    return await db.transaction(async (tx): Promise<PotOutcome> => {
      const [existing] = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            eq(transactions.externalId, txn.id),
            eq(transactions.type, 'transfer'),
            or(
              eq(transactions.transferAccountId, mainAccountId),
              eq(transactions.accountId, mainAccountId),
            ),
          ),
        )
        .limit(1)
        .for('update');
      if (existing) return { outcome: 'unchanged' };

      // Deleted by the user: soft delete moved it to the archive, where the
      // lookup above can't see it, so it would come straight back.
      const [archived] = await tx
        .select({ id: deletedTransactions.id })
        .from(deletedTransactions)
        .where(
          and(
            eq(deletedTransactions.userId, userId),
            sql`${deletedTransactions.payload}->>'externalId' = ${txn.id}`,
            sql`${deletedTransactions.payload}->>'type' = 'transfer'`,
          ),
        )
        .limit(1);
      if (archived) return { outcome: 'skipped' };

      const adopted = await adoptHandLoggedTransfer(tx, userId, {
        fromId,
        toId,
        amountMinor,
        date,
        externalId: txn.id,
      });
      if (adopted) return { outcome: 'unchanged' };

      await tx.insert(transactions).values({
        userId,
        type: 'transfer',
        accountId: fromId,
        transferAccountId: toId,
        amountMinor,
        date,
        payee: pot.name,
        note: `${txn.amount > 0 ? 'From' : 'To'} pot (synced from Monzo)`,
        source: 'monzo',
        externalId: txn.id,
      });
      await applyBalanceEffect(
        tx,
        { type: 'transfer', accountId: fromId, transferAccountId: toId, amountMinor },
        1,
      );
      return { outcome: 'imported' };
    });
  } catch {
    // Unique (accountId, externalId): a concurrent sync wrote it first.
    return { outcome: 'skipped' };
  }
}

/** The closest-dated unlinked transfer between these two accounts of exactly this amount. */
async function adoptHandLoggedTransfer(
  tx: Tx,
  userId: string,
  m: {
    fromId: string;
    toId: string;
    amountMinor: number;
    date: string;
    externalId: string;
  },
): Promise<boolean> {
  const distance = sql<number>`abs(${transactions.date} - ${m.date}::date)`;
  const [match] = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, 'transfer'),
        eq(transactions.accountId, m.fromId),
        eq(transactions.transferAccountId, m.toId),
        eq(transactions.amountMinor, m.amountMinor),
        isNull(transactions.externalId),
        sql`${distance} <= ${ADOPT_WINDOW_DAYS}`,
      ),
    )
    .orderBy(distance)
    .limit(1)
    .for('update');
  if (!match) return false;

  await tx
    .update(transactions)
    .set({ externalId: m.externalId, source: 'monzo' })
    .where(eq(transactions.id, match.id));
  return true;
}
