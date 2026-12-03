import { and, desc, eq, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { transactions } from '@/lib/db/schema';

/**
 * Suggests a category for a newly-synced spend transaction, based on payee
 * history. Only ever reads past categorized transactions to guess forward —
 * never writes to or changes anything that already exists. Auto-applies only
 * when this exact payee has been categorized the same way at least 3 times
 * before, and that category is a clear majority (not a payee genuinely split
 * across two categories) — otherwise returns null and the transaction lands
 * in the review queue instead of guessing wrong.
 *
 * Training data is manually-entered transactions, plus Monzo-synced ones a
 * human has explicitly reviewed (humanReviewed) — never an unreviewed
 * auto-categorized guess. Otherwise a single wrong guess could count as
 * "confirmed" evidence for the next suggestion, letting an error
 * self-reinforce (or, within one sync batch, cascade across same-payee
 * transactions before a human ever reviewed the first one).
 */
export async function suggestCategory(userId: string, payee: string): Promise<string | null> {
  const rows = await db
    .select({
      categoryId: transactions.categoryId,
      count: sql<number>`count(*)::int`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, 'spend'),
        eq(transactions.payee, payee),
        or(
          eq(transactions.source, 'manual'),
          and(eq(transactions.source, 'monzo'), eq(transactions.humanReviewed, true)),
        ),
      ),
    )
    .groupBy(transactions.categoryId)
    .orderBy(desc(sql`count(*)`));

  const top = rows[0];
  if (!top || !top.categoryId || top.count < 3) return null;

  const total = rows.reduce((sum, r) => sum + r.count, 0);
  if (top.count / total < 0.8) return null;

  return top.categoryId;
}
