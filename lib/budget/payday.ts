/**
 * Paycheck bucket math. Pure functions, no DB. Money is pence integers.
 * Calculator only — never writes transactions. Percentages apply to gross pay.
 *
 * Order: Debt → Tax → Invest → Give → Self-invest → Expenses → Play (remainder).
 *
 * Play = pay − debt − tax − invest − give − self-invest − reserved expenses.
 *
 * Auto-trim: if Play would be negative at the configured percentages, the three
 * discretionary "savings" buckets (invest / give / self-invest) are reduced
 * UNIFORMLY (10→9→8…) by the smallest whole-percent step that brings Play back
 * to ≥ 0. Debt and Tax are never trimmed (tax is owed, debt is deliberate).
 * If even 0/0/0 can't cover the essentials, Play stays negative and we flag it
 * (the honest "your expenses exceed your pay" signal). The trim is per-calc and
 * does NOT persist — a richer paycheck next month gets the full percentages.
 */

export type PaydayInput = {
  payMinor: number;
  expensesMinor: number;
  investPercent: number;
  givePercent: number;
  selfInvestPercent: number;
  hasCcDebt: boolean;
  debtPercent: number;
  selfEmployed: boolean;
  taxPercent: number;
  /**
   * Pay-rise excess held out of `payMinor` (see `setAsideAboveBaseline`). Tax is
   * still owed on it, so the Tax bucket is taken on `payMinor + this`, and the
   * extra tax is paid out of the excess rather than out of Play. Absent = 0.
   */
  taxExcessMinor?: number;
};

/**
 * The amount the percentage split actually applies to.
 *
 * A single deposit can carry money that was never income — an expense
 * reimbursement paid back in the same transfer. Splitting the gross would take
 * Invest/Give/Tax/Debt percentages out of money that is owed straight back out,
 * over-allocating every bucket by that share (on a £2,500.00 deposit carrying
 * £200.00 of reimbursement, a 10% bucket is £20.00 too big).
 *
 * Clamped both ways: never negative, and a reimbursement larger than the pay
 * can only ever take the base to zero rather than driving every bucket
 * negative. `gross - splitBase(gross, r)` is therefore the *applied*
 * reimbursement, which is what Play money must hold back.
 */
export function splitBase(grossMinor: number, reimbursementMinor: number): number {
  const gross = Math.max(0, grossMinor);
  const claimed = Math.max(0, Math.round(reimbursementMinor));
  return gross - Math.min(claimed, gross);
}

/**
 * The part of a pay rise to put aside instead of splitting.
 *
 * `baselineMinor` is the pay the user's life was budgeted on before the rise.
 * Anything earned above it is held out of the percentage split (so the
 * Invest/Give/Self-invest percentages stay sized to the old pay) and out of
 * Play money, until it's moved to a pot of its own. `payMinor` is the figure
 * after any reimbursement — only real earnings count towards the rise.
 *
 * Null/zero baseline means the feature is off. Pay at or below the baseline sets
 * nothing aside, so a short month never goes negative.
 */
export function setAsideAboveBaseline(
  payMinor: number,
  baselineMinor: number | null,
): number {
  if (baselineMinor == null || baselineMinor <= 0) return 0;
  return Math.max(0, Math.round(payMinor) - Math.round(baselineMinor));
}

/**
 * Split a pay-rise excess into the tax owed on it and what's left to set aside.
 *
 * Tax is owed on the full pay, rise included, even though the other percentages
 * run on the baseline. That tax comes out of the excess, so the set-aside holds
 * only what remains — otherwise the same money would be held twice.
 */
export function splitExcess(
  excessMinor: number,
  selfEmployed: boolean,
  taxPercent: number,
): { taxMinor: number; keepMinor: number } {
  const taxMinor = selfEmployed ? pctOf(excessMinor, taxPercent) : 0;
  return { taxMinor, keepMinor: excessMinor - taxMinor };
}

export type PaydayResult = {
  debtMinor: number;
  investMinor: number;
  giveMinor: number;
  selfInvestMinor: number;
  taxMinor: number;
  expensesMinor: number;
  playMinor: number;
  /**
   * Tax on the pay-rise excess, already inside `taxMinor`. Paid out of the
   * set-aside, so Play must not bear it — `resolveSplit` adds it back.
   */
  taxOnExcessMinor: number;
  /**
   * Present only when the configured percentages were auto-trimmed because Play
   * would otherwise be negative. Holds the effective (reduced) percentages used.
   */
  adjustment?: {
    effectiveInvestPercent: number;
    effectiveGivePercent: number;
    effectiveSelfInvestPercent: number;
    /** True if even 0/0/0 still leaves Play negative — a real shortfall. */
    stillNegative: boolean;
  };
};

function pctOf(amountMinor: number, percent: number): number {
  return Math.round((amountMinor * percent) / 100);
}

type Split = Omit<PaydayResult, 'adjustment'> & {
  effective: { invest: number; give: number; selfInvest: number };
};

/**
 * Split at the configured percentages, with all three discretionary buckets
 * reduced by `decrement` whole percentage points (floored at 0).
 */
function computeSplit(input: PaydayInput, decrement = 0): Split {
  const invest = Math.max(0, input.investPercent - decrement);
  const give = Math.max(0, input.givePercent - decrement);
  const selfInvest = Math.max(0, input.selfInvestPercent - decrement);

  const debtMinor = input.hasCcDebt ? pctOf(input.payMinor, input.debtPercent) : 0;
  const taxOnExcessMinor = input.selfEmployed
    ? pctOf(input.taxExcessMinor ?? 0, input.taxPercent)
    : 0;
  const taxMinor =
    (input.selfEmployed ? pctOf(input.payMinor, input.taxPercent) : 0) + taxOnExcessMinor;
  const investMinor = pctOf(input.payMinor, invest);
  const giveMinor = pctOf(input.payMinor, give);
  const selfInvestMinor = pctOf(input.payMinor, selfInvest);

  // Tax on the rise comes out of the rise (the set-aside), not out of Play.
  const playMinor =
    input.payMinor +
    taxOnExcessMinor -
    debtMinor -
    taxMinor -
    investMinor -
    giveMinor -
    selfInvestMinor -
    input.expensesMinor;

  return {
    debtMinor,
    investMinor,
    giveMinor,
    selfInvestMinor,
    taxMinor,
    expensesMinor: input.expensesMinor,
    playMinor,
    taxOnExcessMinor,
    effective: { invest, give, selfInvest },
  };
}

/**
 * Drop the internal `effective` percentages — they exist only so the trim loop
 * can report what it settled on, and aren't part of the result.
 */
function strip(split: Split): Omit<PaydayResult, 'adjustment'> {
  const { effective: _effective, ...rest } = split;
  return rest;
}

export function computePayday(input: PaydayInput): PaydayResult {
  const base = computeSplit(input);
  if (base.playMinor >= 0) return strip(base);

  // Play is negative — trim the three discretionary buckets uniformly until
  // Play ≥ 0, or until all three hit 0% (the most we can give back).
  const maxPct = Math.max(
    input.investPercent,
    input.givePercent,
    input.selfInvestPercent,
  );

  let chosen = computeSplit(input, maxPct); // all three floored to 0
  let stillNegative = chosen.playMinor < 0;

  for (let d = 1; d <= maxPct; d++) {
    const trial = computeSplit(input, d);
    if (trial.playMinor >= 0) {
      chosen = trial;
      stillNegative = false;
      break;
    }
  }

  return {
    ...strip(chosen),
    adjustment: {
      effectiveInvestPercent: chosen.effective.invest,
      effectiveGivePercent: chosen.effective.give,
      effectiveSelfInvestPercent: chosen.effective.selfInvest,
      stillNegative,
    },
  };
}

/** Buckets whose amount the user can manually override (Play is the residual). */
export type AdjustableBucket = 'debt' | 'tax' | 'invest' | 'give' | 'self_invest';

export type ResolvedSplit = {
  debtMinor: number;
  taxMinor: number;
  investMinor: number;
  giveMinor: number;
  selfInvestMinor: number;
  expensesMinor: number;
  playMinor: number;
};

/**
 * Apply manual per-bucket overrides on top of the computed split. Play money is
 * the shock absorber — it's always the residual, so lowering a bucket flows the
 * spare into Play and raising one pulls it back out. Pure.
 */
export function resolveSplit(
  base: PaydayResult,
  overrides: Partial<Record<AdjustableBucket, number>>,
  payMinor: number,
): ResolvedSplit {
  const debtMinor = overrides.debt ?? base.debtMinor;
  const taxMinor = overrides.tax ?? base.taxMinor;
  const investMinor = overrides.invest ?? base.investMinor;
  const giveMinor = overrides.give ?? base.giveMinor;
  const selfInvestMinor = overrides.self_invest ?? base.selfInvestMinor;
  const playMinor =
    payMinor +
    base.taxOnExcessMinor -
    debtMinor -
    taxMinor -
    investMinor -
    giveMinor -
    selfInvestMinor -
    base.expensesMinor;
  return {
    debtMinor,
    taxMinor,
    investMinor,
    giveMinor,
    selfInvestMinor,
    expensesMinor: base.expensesMinor,
    playMinor,
  };
}

export function bucketAmountOf(
  resolved: ResolvedSplit,
  bucket: AdjustableBucket,
): number {
  switch (bucket) {
    case 'debt':
      return resolved.debtMinor;
    case 'tax':
      return resolved.taxMinor;
    case 'invest':
      return resolved.investMinor;
    case 'give':
      return resolved.giveMinor;
    case 'self_invest':
      return resolved.selfInvestMinor;
  }
}

/**
 * The most a bucket can be raised to without pushing Play below zero:
 * its current amount + whatever Play money is currently left.
 */
export function maxBucketAmount(
  resolved: ResolvedSplit,
  bucket: AdjustableBucket,
): number {
  return bucketAmountOf(resolved, bucket) + resolved.playMinor;
}

/**
 * Fraction of the last recorded pay an income has to reach before the app will
 * offer it as "was this your pay?".
 *
 * Why a threshold at all: since bank sync landed, every refund and every friend
 * paying you back arrives as an `income` row. Offering all of them would make
 * the prompt noise the user learns to dismiss. Why *half*: pay varies (overtime,
 * a short month, a bonus) so the test has to be loose, but a refund big enough
 * to clear half a salary is rare. Miss one and nothing breaks — the manual
 * amount form is still there, and its duplicate guard still catches the double.
 */
export const PAY_CANDIDATE_MIN_FRACTION = 0.5;

/**
 * Does this income look like pay? With no previous payday on record there's
 * nothing to compare against, so anything qualifies and the user picks.
 */
export function looksLikePay(amountMinor: number, lastPayMinor: number | null): boolean {
  if (amountMinor <= 0) return false;
  if (lastPayMinor == null || lastPayMinor <= 0) return true;
  return amountMinor >= Math.round(lastPayMinor * PAY_CANDIDATE_MIN_FRACTION);
}
