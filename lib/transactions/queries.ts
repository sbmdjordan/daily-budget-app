import { aliasedTable, and, count, desc, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { categories, financialAccounts, transactions } from '@/lib/db/schema';

export async function countNeedsReview(userId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.needsReview, true)));
  return row?.n ?? 0;
}

export type TransactionRow = {
  id: string;
  type: 'spend' | 'income' | 'transfer' | 'adjustment';
  date: string;
  amountMinor: number;
  payee: string | null;
  /** Plain-English reading of the payee from the review pop-up, if any. */
  payeeHint: string | null;
  note: string | null;
  accountId: string;
  accountName: string;
  transferAccountId: string | null;
  transferAccountName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  needsReview: boolean;
  /** Set on a spend funded by moving money in from another account. */
  coveredFromAccountId: string | null;
  coveredFromAccountName: string | null;
};

/**
 * A transaction with every name it references resolved in one query — its own
 * account, a transfer's destination, its category, and the account a covered
 * spend was funded from.
 *
 * One builder rather than one per caller: a row read for the list and the same
 * row read for the edit screen have to agree on what they say, and four joins
 * copied per query is how they stop agreeing.
 */
function selectTransactions() {
  const fromAcct = aliasedTable(financialAccounts, 'from_acct');
  const toAcct = aliasedTable(financialAccounts, 'to_acct');
  const coverAcct = aliasedTable(financialAccounts, 'cover_acct');

  return db
    .select({
      id: transactions.id,
      type: transactions.type,
      date: transactions.date,
      amountMinor: transactions.amountMinor,
      payee: transactions.payee,
      payeeHint: transactions.payeeHint,
      note: transactions.note,
      accountId: transactions.accountId,
      accountName: fromAcct.name,
      transferAccountId: transactions.transferAccountId,
      transferAccountName: toAcct.name,
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      needsReview: transactions.needsReview,
      coveredFromAccountId: transactions.coveredFromAccountId,
      coveredFromAccountName: coverAcct.name,
    })
    .from(transactions)
    .innerJoin(fromAcct, eq(transactions.accountId, fromAcct.id))
    .leftJoin(toAcct, eq(transactions.transferAccountId, toAcct.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(coverAcct, eq(transactions.coveredFromAccountId, coverAcct.id));
}

export async function getTransactions(
  userId: string,
  options: {
    types?: TransactionRow['type'][];
    needsReview?: boolean;
    categoryId?: string;
    limit?: number;
  } = {},
): Promise<TransactionRow[]> {
  const conditions = [eq(transactions.userId, userId)];
  if (options.types && options.types.length > 0) {
    conditions.push(inArray(transactions.type, options.types));
  }
  if (options.needsReview) {
    conditions.push(eq(transactions.needsReview, true));
  }
  if (options.categoryId) {
    conditions.push(eq(transactions.categoryId, options.categoryId));
  }

  return selectTransactions()
    .where(and(...conditions))
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .limit(options.limit ?? 200);
}

export async function getTransactionById(
  userId: string,
  id: string,
): Promise<TransactionRow | null> {
  const rows = await selectTransactions()
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
    .limit(1);

  return rows[0] ?? null;
}

export type DayGroup = { dayKey: string; rows: TransactionRow[] };
export type MonthGroup = { monthKey: string; days: DayGroup[] };

/**
 * Group date-sorted rows into months, and each month into days. Relies on
 * `rows` already being ordered newest-first (as getTransactions returns them),
 * so a single sequential pass keeps both levels in order without sorting again.
 */
export function groupByMonthAndDay(rows: TransactionRow[]): MonthGroup[] {
  const months: MonthGroup[] = [];
  for (const r of rows) {
    const mk = r.date.slice(0, 7); // YYYY-MM
    const dk = r.date; // YYYY-MM-DD
    let month = months[months.length - 1];
    if (!month || month.monthKey !== mk) {
      month = { monthKey: mk, days: [] };
      months.push(month);
    }
    let day = month.days[month.days.length - 1];
    if (!day || day.dayKey !== dk) {
      day = { dayKey: dk, rows: [] };
      month.days.push(day);
    }
    day.rows.push(r);
  }
  return months;
}
