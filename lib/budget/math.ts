/**
 * Budget math. Pure functions, no DB. Amounts are integers in minor units (pence).
 * No carryover by design — each month is independent.
 */

export type MonthKey = string;

export function monthKey(d: Date): MonthKey {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
}

export function isSameMonth(a: Date, b: Date): boolean {
  return a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth();
}

export function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

/**
 * Days remaining in `month` as of `today`. Today counts as a spending day —
 * matches the existing Actual fork's daily-avg behaviour.
 *  - today before month: full days_in_month
 *  - today inside month: last_day - today_day + 1
 *  - today after month: 0
 */
export function daysRemainingInMonth(month: Date, today: Date): number {
  const year = month.getUTCFullYear();
  const m0 = month.getUTCMonth();
  const dim = daysInMonth(year, m0);

  if (
    today.getUTCFullYear() < year ||
    (today.getUTCFullYear() === year && today.getUTCMonth() < m0)
  ) {
    return dim;
  }
  if (
    today.getUTCFullYear() > year ||
    (today.getUTCFullYear() === year && today.getUTCMonth() > m0)
  ) {
    return 0;
  }
  return dim - today.getUTCDate() + 1;
}

/**
 * Resolve the budgeted amount for a category in a given month.
 * Returns the override if one exists, else the category's default.
 */
export function resolveMonthlyBudget(
  defaultAmountMinor: number,
  overrideAmountMinor: number | null | undefined,
): number {
  return overrideAmountMinor ?? defaultAmountMinor;
}

/**
 * Pro-rate a default monthly amount for a partial first month.
 * Used at signup so daily-avg isn't computed against a full-month budget.
 * Rounds to the nearest minor unit.
 */
export function prorateForFirstMonth(
  defaultAmountMinor: number,
  month: Date,
  signupDate: Date,
): number {
  if (!isSameMonth(month, signupDate)) return defaultAmountMinor;
  const dim = daysInMonth(month.getUTCFullYear(), month.getUTCMonth());
  const remaining = dim - signupDate.getUTCDate() + 1;
  return Math.round((defaultAmountMinor * remaining) / dim);
}

/**
 * The part of a category's spend that actually draws down its budget.
 *
 * Spend marked "covered from" another account was funded by moving money in
 * from somewhere else (a savings pot, an investment account), so the envelope
 * was never really used — it must not count against the budget or the Play
 * pool. The paired transfer keeps both account balances right; this keeps the
 * budget right.
 *
 * Clamped at 0 as a safety net. `covered` can only ever be a subset of `spent`
 * by construction (it sums the same rows), so a negative here would mean the
 * two totals came from different queries — return 0 rather than silently
 * inflating the remaining budget.
 */
export function budgetedSpend(spentMinor: number, coveredMinor: number): number {
  return Math.max(spentMinor - coveredMinor, 0);
}

/**
 * Remaining budget = budget - sum of spend transactions in [month_start, month_end].
 * Transfers, income, and adjustments are excluded — caller passes only `spend` totals.
 */
export function categoryRemaining(
  monthlyBudgetMinor: number,
  spentThisMonthMinor: number,
): number {
  return monthlyBudgetMinor - spentThisMonthMinor;
}

/**
 * Daily allowance for the rest of the month.
 * Floors at £0 — once over budget, the allowance is 0, not negative.
 * If there are no days left, returns 0 (avoids div-by-zero, matches "month is over").
 */
export function categoryDailyAvg(
  monthlyBudgetMinor: number,
  spentThisMonthMinor: number,
  daysRemaining: number,
): number {
  if (daysRemaining <= 0) return 0;
  const remaining = Math.max(categoryRemaining(monthlyBudgetMinor, spentThisMonthMinor), 0);
  return remaining / daysRemaining;
}

/**
 * Month savings: positive if under budget, negative if over.
 * Drives the month-end savings summary.
 */
export function categorySavings(
  monthlyBudgetMinor: number,
  spentThisMonthMinor: number,
): number {
  return monthlyBudgetMinor - spentThisMonthMinor;
}

/**
 * Play money measured from the money that is actually there.
 *
 * The older model projected forward from a payday snapshot: pay, minus the
 * savings buckets, minus a full month of reserved expenses. That figure could
 * only ever be as accurate as three stored fields (last pay amount, last payday
 * date, payday state), and nothing could check it against reality — the same
 * fields behind the 1 August "reset" and the 4 August data loss.
 *
 * This is anchored instead to the current account balance, so an unlogged
 * spend, a refund, or an amount that settled differently all wash out by
 * themselves on the next sync, and the result can be verified against Monzo.
 *
 * `untransferredAllocationsMinor` is the part that's easy to miss: money for
 * Investing / Giving / Self-investment sits in the current account until it is
 * actually moved out, so it has to come off. Once moved, the real balance drops
 * and this term goes to zero on its own — it can never double-count.
 *
 * The Play allocation itself is deliberately NOT subtracted: play money is what
 * stays behind to be spent.
 *
 * `spendableBalanceMinor` is a total across every account spendable money can
 * sit in, not one account. Cash withdrawn from the current account is still
 * Play money — it has only changed form — so the caller must include it or a
 * withdrawal reads exactly like spending the money (see `getBudgetSnapshot`).
 */
export function playFromBalance(input: {
  spendableBalanceMinor: number;
  remainingExpensesMinor: number;
  untransferredAllocationsMinor: number;
}): number {
  return (
    input.spendableBalanceMinor -
    input.remainingExpensesMinor -
    input.untransferredAllocationsMinor
  );
}

/**
 * What a category still has to spend, floored at zero.
 *
 * Floored because an overspent envelope has already taken its money out of the
 * account balance. Letting it go negative would add that overspend back as
 * spendable, which is exactly backwards.
 */
export function remainingExpense(
  monthlyBudgetMinor: number,
  spentThisMonthMinor: number,
): number {
  return Math.max(0, monthlyBudgetMinor - spentThisMonthMinor);
}
