import { and, asc, eq } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { categories, transactions } from '@/lib/db/schema';

/**
 * File one spend under a category, as a human's confirmed choice.
 *
 * Only the category and the two review flags change. Category does not enter
 * any balance (see `applyBalanceEffect`), so there is no balance to reverse,
 * and amount, account, date and any "covered from" pairing are untouched.
 * Marks `humanReviewed`, so `suggestCategory` learns from it: three taps of
 * the same category for one payee and that payee files itself from then on.
 *
 * Returns false (and writes nothing) unless the row is this user's spend and
 * the category is this user's, live, non-transfer category.
 */
export async function fileSpend(
  userId: string,
  transactionId: string,
  categoryId: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [cat] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.id, categoryId),
          eq(categories.userId, userId),
          eq(categories.archived, false),
          eq(categories.hideFromBudget, false),
        ),
      )
      .limit(1);
    if (!cat) return false;

    const updated = await tx
      .update(transactions)
      .set({ categoryId, needsReview: false, humanReviewed: true })
      .where(
        and(
          eq(transactions.id, transactionId),
          eq(transactions.userId, userId),
          eq(transactions.type, 'spend'),
        ),
      )
      .returning({ id: transactions.id });
    return updated.length === 1;
  });
}

/** Oldest spend still waiting for review, for "next" after each tap. */
export async function nextToReview(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.needsReview, true), eq(transactions.type, 'spend')))
    .orderBy(asc(transactions.date), asc(transactions.createdAt))
    .limit(1);
  return row?.id ?? null;
}
