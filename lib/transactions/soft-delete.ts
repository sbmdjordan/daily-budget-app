/**
 * Deleting a transaction archives it first, so nothing the app removes is ever
 * actually gone.
 *
 * Built after a reversal bug deleted a real salary row on
 * production and the only route back was reading the gap off Monzo's balance
 * and re-typing the amount. The point isn't that that particular bug can recur
 * — it's fixed — it's that a hard delete gives you no way back from the *next*
 * one, and the damage lands on account balances, which nothing re-derives.
 *
 * The archive is a separate table on purpose. See `deletedTransactions` in
 * schema.ts for why a `deleted_at` flag would have been the more dangerous
 * choice here.
 */
import { and, desc, eq } from 'drizzle-orm';
import { db, type Tx } from '@/lib/db/client';
import { deletedTransactions, transactions } from '@/lib/db/schema';
import { applyBalanceEffect } from './balance';

type TransactionRow = typeof transactions.$inferSelect;

/** What removed it, so the restore list can say. */
export type DeleteReason = 'manual' | 'payday' | 'cover';

/**
 * Archive a transaction and remove it from the live table.
 *
 * Deliberately does NOT touch balances: every caller already reverses the
 * balance effect itself (and did before this existed), so doing it here would
 * double-reverse. `restoreTransaction` re-applies it on the way back.
 */
export async function archiveTransaction(
  tx: Tx,
  userId: string,
  row: TransactionRow,
  reason: DeleteReason = 'manual',
): Promise<void> {
  await tx.insert(deletedTransactions).values({
    userId,
    transactionId: row.id,
    reason,
    payload: row as unknown as Record<string, unknown>,
  });
  await tx.delete(transactions).where(eq(transactions.id, row.id));
}

export type DeletedTransactionRow = {
  id: string;
  transactionId: string;
  deletedAt: Date;
  reason: string;
  type: string;
  amountMinor: number;
  date: string;
  payee: string | null;
  note: string | null;
};

/** Recently deleted transactions, newest first, for the restore screen. */
export async function listDeletedTransactions(
  userId: string,
  limit = 50,
): Promise<DeletedTransactionRow[]> {
  const rows = await db
    .select()
    .from(deletedTransactions)
    .where(eq(deletedTransactions.userId, userId))
    .orderBy(desc(deletedTransactions.deletedAt))
    .limit(limit);

  return rows.map((r) => {
    const p = r.payload as Record<string, unknown>;
    return {
      id: r.id,
      transactionId: r.transactionId,
      deletedAt: r.deletedAt,
      reason: r.reason,
      type: String(p.type ?? 'spend'),
      amountMinor: Number(p.amountMinor ?? 0),
      date: String(p.date ?? ''),
      payee: (p.payee as string | null) ?? null,
      note: (p.note as string | null) ?? null,
    };
  });
}

/**
 * Put an archived transaction back, balance effect and all.
 *
 * Restores the original `id`, so anything still pointing at it (a spend's
 * `coverTransferId`, a `paydayState` entry) lines up again rather than
 * dangling. Columns are mapped explicitly rather than spread: a value that
 * round-tripped through jsonb shouldn't be handed to the driver unchecked, and
 * the payload keeps the full original either way.
 */
export async function restoreTransaction(userId: string, archiveId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [arch] = await tx
      .select()
      .from(deletedTransactions)
      .where(and(eq(deletedTransactions.id, archiveId), eq(deletedTransactions.userId, userId)))
      .limit(1);
    if (!arch) throw new Error('That deleted transaction is no longer available.');

    const p = arch.payload as Record<string, unknown>;

    // Already back (a double-tap, or restored in another tab). Drop the archive
    // rather than inserting a duplicate or re-applying the balance twice.
    const [existing] = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.id, arch.transactionId))
      .limit(1);
    if (existing) {
      await tx.delete(deletedTransactions).where(eq(deletedTransactions.id, arch.id));
      return;
    }

    const type = String(p.type) as TransactionRow['type'];
    const accountId = String(p.accountId);
    const transferAccountId = (p.transferAccountId as string | null) ?? null;
    const amountMinor = Number(p.amountMinor);

    await tx.insert(transactions).values({
      id: arch.transactionId,
      userId,
      type,
      accountId,
      transferAccountId,
      categoryId: (p.categoryId as string | null) ?? null,
      amountMinor,
      date: String(p.date),
      payee: (p.payee as string | null) ?? null,
      note: (p.note as string | null) ?? null,
      source: (p.source as 'manual' | 'monzo') ?? 'manual',
      externalId: (p.externalId as string | null) ?? null,
      needsReview: Boolean(p.needsReview),
      humanReviewed: Boolean(p.humanReviewed),
      payeeHint: (p.payeeHint as string | null) ?? null,
      coveredFromAccountId: (p.coveredFromAccountId as string | null) ?? null,
      coverTransferId: (p.coverTransferId as string | null) ?? null,
    });

    await applyBalanceEffect(tx, { type, accountId, transferAccountId, amountMinor }, 1);

    await tx.delete(deletedTransactions).where(eq(deletedTransactions.id, arch.id));
  });
}
