import { and, asc, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import {
  budgetOverrides,
  categories,
  categoryGroups,
  financialAccounts,
  transactions,
  users,
} from '@/lib/db/schema';
import type {
  PaydayBucketKey,
  PaydayState,
} from '@/lib/db/schema';
import {
  budgetedSpend,
  categoryDailyAvg,
  categoryRemaining,
  categorySavings,
  daysRemainingInMonth,
  monthKey,
  playFromBalance,
  remainingExpense,
  resolveMonthlyBudget,
} from './math';
import {
  bucketAmountOf,
  computePayday,
  looksLikePay,
  resolveSplit,
  setAsideAboveBaseline,
  splitBase,
  splitExcess,
  type AdjustableBucket,
  type PaydayResult,
  type ResolvedSplit,
} from './payday';
import { daysRemainingInCycle, daysSincePayday, nextPaydayEstimate } from './cycle';
import { todayInZone, toYmd, utcDayKey } from '@/lib/date';
import { resolveTimeZone } from '@/lib/user/timezone';

export type BudgetCategoryRow = {
  id: string;
  name: string;
  pinned: boolean;
  monthlyBudgetMinor: number;
  /** Spend that draws down the envelope — excludes anything covered. */
  spentMinor: number;
  /** Spend funded from another account, so it doesn't touch the envelope. */
  coveredMinor: number;
  remainingMinor: number;
  dailyAvgMinor: number;
  savingsMinor: number;
};

export type BudgetGroup = {
  id: string;
  name: string;
  rows: BudgetCategoryRow[];
  totalBudgetMinor: number;
  totalSpentMinor: number;
};

/** A category funded from the shared Play pool — tracked by spend, no envelope. */
export type FromPlayRow = {
  id: string;
  name: string;
  pinned: boolean;
  /** Spend that draws down the Play pool — excludes anything covered. */
  spentMinor: number;
  /** Spend funded from another account, so it doesn't touch the Play pool. */
  coveredMinor: number;
};

/** A manual addition to Play money this payday, moved in from another account. */
export type PlayTopUpRow = {
  txnId: string;
  accountId: string;
  accountName: string;
  amountMinor: number;
};

/**
 * The shared Play Money pool.
 *
 * `leftMinor` = the current account balance, minus bills still to pay this
 * month, minus any payday allocation not yet transferred out. Measured from
 * real money rather than projected from a payday snapshot, so it self-corrects
 * and can be checked against Monzo (see `playFromBalance`).
 *
 * `spentMinor` still reports from-Play spend over the pay cycle for the "spent"
 * line; it is NOT subtracted from `leftMinor`, because that spend has already
 * left the balance.
 */
export type PlaySummary = {
  hasPay: boolean;
  payMinor: number;
  reservedMinor: number;
  /** Bills still to pay this month — what Play is measured against. */
  remainingExpensesMinor: number;
  /**
   * Combined balance of every account spendable money sits in — the account
   * pay lands in, plus any `cash` account. The anchor for `leftMinor`.
   *
   * Cash counts because withdrawing it doesn't spend it. A transfer from the
   * current account to a Cash account moves money between two accounts that
   * are both in this total, so it nets to zero, which is the point.
   */
  spendableBalanceMinor: number;
  /** Payday allocations still sitting in the current account, not yet moved out. */
  untransferredAllocationsMinor: number;
  /**
   * Part of this payday that was never income and is owed back out. Held out of
   * both the split and Play money until it's marked paid. 0 for most paydays.
   */
  reimbursementMinor: number;
  totalMinor: number;
  spentMinor: number;
  /** From-Play spend funded from another account — doesn't draw the pool down. */
  coveredMinor: number;
  leftMinor: number;
  dailyAvgMinor: number;
  /** First day of the current pay cycle (`YYYY-MM-DD`); null until pay is logged. */
  cycleStartYmd: string | null;
  /**
   * Days the pot still has to last, today included. 0 once payday is due.
   *
   * **An estimate, not a known date.** The app never learns when the user is
   * actually paid — only when they last said "I've been paid" — so this counts
   * to `nextPaydayEstimate` (last payday + one month). Anything showing it, or
   * a figure divided by it, must read as approximate.
   */
  estimatedDaysRemaining: number;
  /** Whole days the current cycle has been running. Known for certain. */
  daysSincePay: number;
  /** The *estimated* next payday has passed with no new payday recorded. */
  paydayDue: boolean;
  rows: FromPlayRow[];
  /** Savings buckets were auto-trimmed this month to keep Play out of the red. */
  trimmed: boolean;
  trimmedToPercent: number | null;
  /** Even at 0% savings, pay can't cover the essentials — a real shortfall. */
  stillNegative: boolean;
  /** Account the payday income landed in — top-ups move money in from elsewhere. */
  mainAccountId: string | null;
  /** Manual top-ups added to Play this payday, and their combined total. */
  topUps: PlayTopUpRow[];
  topUpMinor: number;
};

/** The user's payday settings, read once per snapshot. */
type PaydaySettings = {
  lastPaydayAmountMinor: number | null;
  /**
   * What the percentages were actually applied to: the gross pay less any
   * reimbursement. Carried here rather than re-derived by `getPaydaySplit`, so
   * the Budget tab and the payday screen can't split on different bases.
   */
  splitBaseMinor: number;
  /** The reimbursement that produced that base, after clamping. */
  reimbursementMinor: number;
  /** Pay above the baseline, less tax owed on it: held out of the split and Play. */
  setAsideMinor: number;
  lastPaydayAt: Date | null;
  hasCcDebt: boolean;
  selfEmployed: boolean;
  mainAccountId: string | null;
  bucketAccounts: Partial<Record<PaydayBucketKey, string>>;
  paydayState: PaydayState | null;
};

export type BudgetSnapshot = {
  monthKey: string;
  daysRemaining: number;
  groups: BudgetGroup[];
  totalBudgetMinor: number;
  totalSpentMinor: number;
  totalRemainingMinor: number;
  play: PlaySummary;
  /**
   * The payday split behind the Play figure, and the settings it came from.
   *
   * Exposed because `getPaydaySplit` needs exactly this. It used to re-read the
   * user row and re-run `computePayday` with the same inputs, which was two
   * round trips for one answer — and, worse, two places the payday screen and
   * the Budget tab could drift apart on the same numbers. One calculation now,
   * read by both.
   */
  paydayBase: PaydayResult;
  paydaySettings: PaydaySettings;
};

function firstOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function firstOfNextMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
}

type SpendTotals = { spent: Map<string, number>; covered: Map<string, number> };

/**
 * Sum spend per category over a date window, splitting out the part covered
 * from another account. `toYmdInclusive` of null means open-ended — used for
 * the pay cycle, which has no end until the next payday is recorded.
 *
 * Both totals come from the same rows, so `covered` can never exceed the total
 * — see `budgetedSpend`.
 */
async function sumSpendByCategory(
  userId: string,
  fromYmd: string,
  toYmdInclusive: string | null,
): Promise<SpendTotals> {
  const rows = await db
    .select({
      categoryId: transactions.categoryId,
      total: sql<string>`COALESCE(SUM(${transactions.amountMinor}), 0)`,
      covered: sql<string>`COALESCE(SUM(CASE WHEN ${transactions.coveredFromAccountId} IS NOT NULL THEN ${transactions.amountMinor} ELSE 0 END), 0)`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, 'spend'),
        gte(transactions.date, fromYmd),
        toYmdInclusive ? lte(transactions.date, toYmdInclusive) : undefined,
      ),
    )
    .groupBy(transactions.categoryId);

  const spent = new Map<string, number>();
  const covered = new Map<string, number>();
  for (const r of rows) {
    if (!r.categoryId) continue;
    spent.set(r.categoryId, Number(r.total));
    covered.set(r.categoryId, Number(r.covered));
  }
  return { spent, covered };
}

/**
 * Build the budget snapshot for `userId` and `month` (any date within the month).
 *
 * `month` and `today` both default to **today in the user's own time zone**,
 * resolved from `users.timezone`. They used to default to `new Date()`, which
 * is UTC once the day-count math reads it — so at 8am in Tokyo on the 1st, the
 * Budget tab showed last month. Callers that pass these explicitly (the tests,
 * and the Budget tab, which needs the month for its own header) must pass a
 * calendar day pinned to UTC midnight, which is what `todayInZone` returns.
 *
 * Returns groups in their configured order, each containing categories with
 * resolved budget (override or default), spent total for the month, and the
 * derived remaining + daily-avg + savings figures.
 */
export async function getBudgetSnapshot(
  userId: string,
  month?: Date,
  today?: Date,
): Promise<BudgetSnapshot> {
  // 1. The user's payday settings. Read first because `users.timezone` decides
  //    what "today" and therefore "this month" mean, and `lastPaydayAt` decides
  //    the window from which Play money is measured. `bucketAccounts` isn't
  //    used here — it's carried so the payday screen doesn't re-read this row.
  const [user] = await db
    .select({
      lastPaydayAmountMinor: users.lastPaydayAmountMinor,
      baselinePayMinor: users.baselinePayMinor,
      lastPaydayAt: users.lastPaydayAt,
      investPercent: users.investPercent,
      givePercent: users.givePercent,
      selfInvestPercent: users.selfInvestPercent,
      hasCcDebt: users.hasCcDebt,
      debtPercent: users.debtPercent,
      selfEmployed: users.selfEmployed,
      taxPercent: users.taxPercent,
      paydayState: users.paydayState,
      mainAccountId: users.mainAccountId,
      bucketAccounts: users.bucketAccounts,
      timezone: users.timezone,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const timeZone = resolveTimeZone(user?.timezone);
  const localToday = todayInZone(timeZone);
  const resolvedToday = today ?? localToday;
  const monthStart = firstOfMonth(month ?? localToday);
  const monthEnd = firstOfNextMonth(month ?? localToday);

  // 2. Categories joined with their group + any override for this month.
  const catRows = await db
    .select({
      catId: categories.id,
      catName: categories.name,
      catSort: categories.sortOrder,
      catPinned: categories.pinned,
      catFundedFromPlay: categories.fundedFromPlay,
      catDefaultMinor: categories.defaultAmountMinor,
      groupId: categoryGroups.id,
      groupName: categoryGroups.name,
      groupSort: categoryGroups.sortOrder,
      overrideMinor: budgetOverrides.amountMinor,
    })
    .from(categories)
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .leftJoin(
      budgetOverrides,
      and(
        eq(budgetOverrides.categoryId, categories.id),
        eq(budgetOverrides.month, utcDayKey(monthStart)),
      ),
    )
    .where(
      and(
        eq(categories.userId, userId),
        eq(categories.archived, false),
        eq(categories.hideFromBudget, false),
      ),
    )
    .orderBy(asc(categoryGroups.sortOrder), asc(categories.sortOrder));

  const lastPaydayAt = user?.lastPaydayAt ?? null;

  // 3. Spend per category, over two different windows on purpose.
  //
  //    Own-budget categories are envelopes for monthly bills, so they reset on
  //    the 1st — "each month is independent" (see math.ts).
  //
  //    From-Play categories draw down a pot that was created at payday, so they
  //    must be measured from the last recorded payday with no end date. Summing
  //    them over the calendar month is what made Play money appear to reset on
  //    the 1st of the month: every pre-1st spend fell out of scope at midnight
  //    and the pot read full again despite no pay having arrived.
  const monthlySpend = await sumSpendByCategory(
    userId,
    utcDayKey(monthStart),
    utcDayKey(new Date(monthEnd.getTime() - 86_400_000)),
  );
  // No payday on record: nothing anchors a cycle, so fall back to the month.
  // `lastPaydayAt` is an instant, so the day it fell on is the user's local
  // day — a payday stamped at 8am in Tokyo is not the previous day's cycle.
  const cycleSpend = lastPaydayAt
    ? await sumSpendByCategory(userId, toYmd(lastPaydayAt, timeZone), null)
    : monthlySpend;

  const daysRemaining = daysRemainingInMonth(monthStart, resolvedToday);
  // Days the Play pot has to last: to the next payday, not to month-end.
  const nextPayday = lastPaydayAt ? nextPaydayEstimate(lastPaydayAt) : null;
  const cycleDaysRemaining = nextPayday
    ? daysRemainingInCycle(nextPayday, resolvedToday)
    : daysRemaining;

  // 4. Fold into groups preserving order. From-Play categories are pulled out
  //    here: they have no envelope, so they don't belong to a group or count
  //    toward reserved expenses — their spend feeds the shared Play pool, and
  //    is read from the pay-cycle window rather than the monthly one.
  const groups: BudgetGroup[] = [];
  const fromPlayRows: FromPlayRow[] = [];
  let totalBudget = 0;
  let totalSpent = 0;
  // Bills still to be paid this month. Floored per category, so an overspent
  // envelope can't add its overspend back as spendable money.
  let remainingExpenses = 0;
  let fromPlaySpent = 0;
  let fromPlayCovered = 0;

  for (const r of catRows) {
    const window = r.catFundedFromPlay ? cycleSpend : monthlySpend;
    const spentRaw = window.spent.get(r.catId) ?? 0;
    const covered = window.covered.get(r.catId) ?? 0;
    // Covered spend was funded from another account, so it never drew down
    // this envelope (or the Play pool) — only the rest counts.
    const spent = budgetedSpend(spentRaw, covered);

    if (r.catFundedFromPlay) {
      fromPlayRows.push({
        id: r.catId,
        name: r.catName,
        pinned: r.catPinned,
        spentMinor: spent,
        coveredMinor: covered,
      });
      fromPlaySpent += spent;
      fromPlayCovered += covered;
      continue;
    }

    const monthly = resolveMonthlyBudget(r.catDefaultMinor, r.overrideMinor ?? null);
    const remaining = categoryRemaining(monthly, spent);
    const dailyAvg = categoryDailyAvg(monthly, spent, daysRemaining);
    const savings = categorySavings(monthly, spent);

    const row: BudgetCategoryRow = {
      id: r.catId,
      name: r.catName,
      pinned: r.catPinned,
      monthlyBudgetMinor: monthly,
      spentMinor: spent,
      coveredMinor: covered,
      remainingMinor: remaining,
      dailyAvgMinor: dailyAvg,
      savingsMinor: savings,
    };

    totalBudget += monthly;
    totalSpent += spent;
    remainingExpenses += remainingExpense(monthly, spent);

    const last = groups[groups.length - 1];
    if (last && last.id === r.groupId) {
      last.rows.push(row);
      last.totalBudgetMinor += monthly;
      last.totalSpentMinor += spent;
    } else {
      groups.push({
        id: r.groupId,
        name: r.groupName,
        rows: [row],
        totalBudgetMinor: monthly,
        totalSpentMinor: spent,
      });
    }
  }

  // 5. Play pool. Pay − allocations − reserved expenses (own-budget total),
  //    auto-trimmed to ≥ 0 when possible. Then drawn down by from-Play spend
  //    since the last payday, and topped up by any manual additions moved in
  //    from another account.
  const hasPay = user?.lastPaydayAmountMinor != null;
  const grossPayMinor = user?.lastPaydayAmountMinor ?? 0;
  // Part of the deposit that was never income (an expense reimbursement owed
  // straight back out). The percentages must not touch it — see `splitBase`.
  const afterReimbursementMinor = splitBase(
    grossPayMinor,
    user?.paydayState?.reimbursementMinor ?? 0,
  );
  // What `splitBase` actually took off, after its clamps. Play money holds this
  // back, so it has to be the same figure the split used — never the raw input.
  const reimbursementMinor = grossPayMinor - afterReimbursementMinor;
  // Pay above the user's pre-rise baseline is carved out the same way: the
  // percentages run on the baseline, and Play holds the excess back.
  const excessMinor = setAsideAboveBaseline(
    afterReimbursementMinor,
    user?.baselinePayMinor ?? null,
  );
  // Tax is still owed on the whole pay, rise included. It comes out of the
  // excess, so only the remainder is set aside.
  const { keepMinor: setAsideMinor } = splitExcess(
    excessMinor,
    user?.selfEmployed ?? false,
    user?.taxPercent ?? 0,
  );
  const payMinor = afterReimbursementMinor - excessMinor;

  const payday = computePayday({
    payMinor,
    expensesMinor: totalBudget, // reserved = own-budget categories only
    investPercent: user?.investPercent ?? 0,
    givePercent: user?.givePercent ?? 0,
    selfInvestPercent: user?.selfInvestPercent ?? 0,
    hasCcDebt: user?.hasCcDebt ?? false,
    debtPercent: user?.debtPercent ?? 0,
    selfEmployed: user?.selfEmployed ?? false,
    taxPercent: user?.taxPercent ?? 0,
    taxExcessMinor: excessMinor,
  });

  // Manual amount overrides shift the residual — Play absorbs the difference.
  const resolvedBase = resolveSplit(payday, user?.paydayState?.overrides ?? {}, payMinor);

  const topUpRaw = user?.paydayState?.playTopUps ?? [];
  const topUpMinor = topUpRaw.reduce((s, t) => s + t.amountMinor, 0);
  let topUps: PlayTopUpRow[] = [];
  if (topUpRaw.length > 0) {
    const accIds = [...new Set(topUpRaw.map((t) => t.accountId))];
    const accs = await db
      .select({ id: financialAccounts.id, name: financialAccounts.name })
      .from(financialAccounts)
      .where(inArray(financialAccounts.id, accIds));
    const nameById = new Map(accs.map((a) => [a.id, a.name]));
    topUps = topUpRaw.map((t) => ({
      ...t,
      accountName: nameById.get(t.accountId) ?? 'Account',
    }));
  }

  // Play money, measured from the money that's actually in the account rather
  // than projected forward from payday. See `playFromBalance` in math.ts for
  // why. Anything already spent from Play has left the balance, so it must not
  // be subtracted a second time here.
  //
  // Spendable money is NOT only in the account pay lands in. Cash withdrawn
  // from it is still Play money — it has changed form, not left. Reading only
  // `mainAccountId` made a withdrawal look identical to spending the money:
  // the transfer debited the current account and Play never saw it arrive, so
  // Play fell by the whole withdrawal (reported 2026-08-05).
  //
  // One query with an OR rather than two reads, so an account that is both the
  // main account and of type `cash` is counted exactly once. Archived accounts
  // are excluded like everywhere else.
  const mainAccountId = user?.mainAccountId ?? null;
  const spendableRows = await db
    .select({ balanceMinor: financialAccounts.balanceMinor })
    .from(financialAccounts)
    .where(
      and(
        eq(financialAccounts.userId, userId),
        eq(financialAccounts.archived, false),
        mainAccountId
          ? or(
              eq(financialAccounts.id, mainAccountId),
              eq(financialAccounts.type, 'cash'),
            )
          : eq(financialAccounts.type, 'cash'),
      ),
    );
  const spendableBalanceMinor = spendableRows.reduce((sum, a) => sum + a.balanceMinor, 0);

  // Savings/obligation buckets still sitting in the current account because the
  // real transfer hasn't been made yet. Play itself is never subtracted — it is
  // what stays behind to be spent.
  const UNTRANSFERRED: AdjustableBucket[] = ['debt', 'tax', 'invest', 'give', 'self_invest'];
  const transfers = user?.paydayState?.transfers ?? {};
  const untransferredAllocationsMinor =
    UNTRANSFERRED.reduce(
      (sum, b) => (transfers[b] ? sum : sum + bucketAmountOf(resolvedBase, b)),
      0,
    ) +
    // A reimbursement behaves exactly like an untransferred bucket: it is money
    // sitting in the account that is already owed elsewhere, so it is not
    // spendable. Once marked paid, the real transfer has taken it out of the
    // balance — subtracting it here as well would drop Play twice.
    (transfers.reimbursement ? 0 : reimbursementMinor) +
    // Set-aside pay is the same: in the account, not spendable, until moved.
    (transfers.set_aside ? 0 : setAsideMinor);

  const playLeft = playFromBalance({
    spendableBalanceMinor,
    remainingExpensesMinor: remainingExpenses,
    untransferredAllocationsMinor,
  });
  // The pot's notional size, derived so the "£X spent of £Y" bar still reads
  // sensibly. Left is the real number; this is presentation.
  const playTotal = playLeft + fromPlaySpent;

  const play: PlaySummary = {
    hasPay,
    payMinor,
    reservedMinor: totalBudget,
    remainingExpensesMinor: remainingExpenses,
    spendableBalanceMinor,
    untransferredAllocationsMinor,
    reimbursementMinor,
    totalMinor: playTotal,
    spentMinor: fromPlaySpent,
    coveredMinor: fromPlayCovered,
    leftMinor: playLeft,
    dailyAvgMinor: hasPay
      ? categoryDailyAvg(playTotal, fromPlaySpent, cycleDaysRemaining)
      : 0,
    cycleStartYmd: lastPaydayAt ? toYmd(lastPaydayAt, timeZone) : null,
    estimatedDaysRemaining: cycleDaysRemaining,
    daysSincePay: lastPaydayAt ? daysSincePayday(lastPaydayAt, resolvedToday) : 0,
    // Past the estimated next payday with nothing new logged. The pot is left
    // exactly as it is — only recording a payday may replace it.
    paydayDue: hasPay && nextPayday != null && cycleDaysRemaining === 0,
    rows: fromPlayRows,
    trimmed: payday.adjustment != null,
    trimmedToPercent: payday.adjustment?.effectiveInvestPercent ?? null,
    stillNegative: payday.adjustment?.stillNegative ?? false,
    mainAccountId: user?.mainAccountId ?? null,
    topUps,
    topUpMinor,
  };

  return {
    monthKey: monthKey(monthStart),
    daysRemaining,
    groups,
    totalBudgetMinor: totalBudget,
    totalSpentMinor: totalSpent,
    totalRemainingMinor: totalBudget - totalSpent,
    play,
    paydayBase: payday,
    paydaySettings: {
      lastPaydayAmountMinor: user?.lastPaydayAmountMinor ?? null,
      splitBaseMinor: payMinor,
      reimbursementMinor,
      setAsideMinor,
      lastPaydayAt,
      hasCcDebt: user?.hasCcDebt ?? false,
      selfEmployed: user?.selfEmployed ?? false,
      mainAccountId,
      bucketAccounts: user?.bucketAccounts ?? {},
      paydayState: user?.paydayState ?? null,
    },
  };
}

/**
 * An income transaction the app can offer as "was this your pay?".
 *
 * Since bank sync, the money arriving is recorded automatically and the payday
 * flow's job is only to say *which* of those rows starts a new cycle. That
 * makes a candidate an existing row to point at, never an amount to re-type.
 */
export type PaydayCandidate = {
  id: string;
  amountMinor: number;
  /** `YYYY-MM-DD` — the date the money landed, which becomes the cycle start. */
  date: string;
  payee: string | null;
  accountId: string;
  accountName: string;
  source: 'manual' | 'monzo';
};

/**
 * Pay-sized income in the current cycle that isn't already spoken for.
 *
 * Deliberately not restricted to `mainAccountId`: pay can land somewhere else,
 * and adopting a candidate sets the main account from the row itself, which is
 * better evidence than the stored guess. Noise is controlled by amount
 * (`looksLikePay`) instead, which doesn't go wrong when an account changes.
 *
 * Ordered most recent first, then largest, so the likeliest pay leads.
 */
export async function getPaydayCandidates(userId: string): Promise<PaydayCandidate[]> {
  const [user] = await db
    .select({
      lastPaydayAmountMinor: users.lastPaydayAmountMinor,
      lastPaydayAt: users.lastPaydayAt,
      paydayState: users.paydayState,
      timezone: users.timezone,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return [];

  const state = user.paydayState;
  // The row this payday already points at is not a candidate to replace itself,
  // and neither is anything the user has explicitly said isn't their pay.
  const excluded = new Set<string>([
    ...(state?.incomeTxnId ? [state.incomeTxnId] : []),
    ...(state?.dismissedIncomeTxnIds ?? []),
  ]);

  // Only the current cycle. Anything dated before the last recorded payday
  // belongs to a cycle that has already been accounted for.
  const fromYmd = user.lastPaydayAt
    ? toYmd(user.lastPaydayAt, resolveTimeZone(user.timezone))
    : null;

  const rows = await db
    .select({
      id: transactions.id,
      amountMinor: transactions.amountMinor,
      date: transactions.date,
      payee: transactions.payee,
      source: transactions.source,
      accountId: transactions.accountId,
      accountName: financialAccounts.name,
    })
    .from(transactions)
    .innerJoin(financialAccounts, eq(financialAccounts.id, transactions.accountId))
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, 'income'),
        eq(financialAccounts.archived, false),
        fromYmd ? gte(transactions.date, fromYmd) : undefined,
      ),
    )
    .orderBy(desc(transactions.date), desc(transactions.amountMinor))
    .limit(25);

  return rows
    .filter((r) => !excluded.has(r.id))
    .filter((r) => looksLikePay(r.amountMinor, user.lastPaydayAmountMinor))
    .slice(0, 5);
}

/** The income row the current payday is anchored to, for display. */
export type PaydayIncomeTxn = {
  id: string;
  amountMinor: number;
  date: string;
  payee: string | null;
  source: 'manual' | 'monzo';
  accountName: string;
  /** True when the payday points at a row it didn't create (see PaydayState). */
  adopted: boolean;
};

export type PaydaySplit = {
  hasPay: boolean;
  paidAt: Date | null;
  /** The whole deposit, exactly as it landed — what the hero figure shows. */
  payMinor: number;
  /** `payMinor` less the reimbursement: what the percentages are applied to. */
  splitBaseMinor: number;
  /** Money in this deposit that was never income. 0 for most paydays. */
  reimbursementMinor: number;
  /** Pay above the baseline — kept out of the percentages and out of Play. */
  setAsideMinor: number;
  reservedMinor: number;
  hasCcDebt: boolean;
  selfEmployed: boolean;
  mainAccountId: string | null;
  bucketAccounts: Partial<Record<PaydayBucketKey, string>>;
  paydayState: PaydayState | null;
  base: PaydayResult;
  resolved: ResolvedSplit;
  /** The transaction this cycle is anchored to; null if there's no payday yet. */
  incomeTxn: PaydayIncomeTxn | null;
};

/**
 * Everything the payday screen + transfer actions need: the user's percentages,
 * reserved-expenses total (own-budget categories, kept identical to the budget
 * snapshot), the computed base split, and the override-resolved split. The
 * single source of truth for bucket amounts — both the UI and the server
 * actions read it so a transfer always moves exactly what's displayed.
 */
export async function getPaydaySplit(
  userId: string,
  today?: Date,
): Promise<PaydaySplit> {
  // Everything the split needs — reserved expenses, the user's settings, and
  // the computed base — already comes out of the snapshot. See `paydayBase`.
  // Omitting `today` lets the snapshot resolve it in the user's own zone.
  const snapshot = await getBudgetSnapshot(userId, today, today);
  const reservedMinor = snapshot.totalBudgetMinor;
  const settings = snapshot.paydaySettings;
  const base = snapshot.paydayBase;

  // The deposit as it landed, and the reduced figure the split runs on. Both
  // come from the snapshot so this screen can't disagree with the Budget tab.
  const payMinor = settings.lastPaydayAmountMinor ?? 0;
  const splitBaseMinor = settings.splitBaseMinor;
  const paydayState = settings.paydayState;

  // The row this cycle is anchored to. Shown on the payday screen so the pot's
  // start date and amount can be traced back to the money that actually landed.
  let incomeTxn: PaydayIncomeTxn | null = null;
  if (paydayState?.incomeTxnId) {
    const [row] = await db
      .select({
        id: transactions.id,
        amountMinor: transactions.amountMinor,
        date: transactions.date,
        payee: transactions.payee,
        source: transactions.source,
        accountName: financialAccounts.name,
      })
      .from(transactions)
      .innerJoin(financialAccounts, eq(financialAccounts.id, transactions.accountId))
      .where(
        and(
          eq(transactions.id, paydayState.incomeTxnId),
          eq(transactions.userId, userId),
        ),
      )
      .limit(1);
    if (row) incomeTxn = { ...row, adopted: paydayState.incomeTxnAdopted === true };
  }

  const resolvedBase = resolveSplit(base, paydayState?.overrides ?? {}, splitBaseMinor);
  const topUpMinor = (paydayState?.playTopUps ?? []).reduce((s, t) => s + t.amountMinor, 0);
  const resolved: ResolvedSplit = {
    ...resolvedBase,
    playMinor: resolvedBase.playMinor + topUpMinor,
  };

  return {
    hasPay: settings.lastPaydayAmountMinor != null,
    paidAt: settings.lastPaydayAt,
    payMinor,
    splitBaseMinor,
    reimbursementMinor: settings.reimbursementMinor,
    setAsideMinor: settings.setAsideMinor,
    reservedMinor,
    hasCcDebt: settings.hasCcDebt,
    selfEmployed: settings.selfEmployed,
    mainAccountId: settings.mainAccountId,
    bucketAccounts: settings.bucketAccounts,
    paydayState,
    base,
    resolved,
    incomeTxn,
  };
}
