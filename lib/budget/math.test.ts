import { describe, expect, it } from 'vitest';
import {
  budgetedSpend,
  categoryDailyAvg,
  categoryRemaining,
  categorySavings,
  daysInMonth,
  daysRemainingInMonth,
  isSameMonth,
  monthKey,
  playFromBalance,
  prorateForFirstMonth,
  remainingExpense,
  resolveMonthlyBudget,
} from './math';

const utcDate = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

describe('monthKey', () => {
  it('formats as YYYY-MM-01', () => {
    expect(monthKey(utcDate(2026, 5, 15))).toBe('2026-05-01');
    expect(monthKey(utcDate(2026, 1, 1))).toBe('2026-01-01');
  });
});

describe('daysInMonth', () => {
  it('handles 31-day months', () => {
    expect(daysInMonth(2026, 0)).toBe(31);
    expect(daysInMonth(2026, 6)).toBe(31);
  });
  it('handles 30-day months', () => {
    expect(daysInMonth(2026, 3)).toBe(30);
  });
  it('handles Feb in non-leap year', () => {
    expect(daysInMonth(2026, 1)).toBe(28);
  });
  it('handles Feb in leap year', () => {
    expect(daysInMonth(2024, 1)).toBe(29);
  });
});

describe('daysRemainingInMonth', () => {
  it('counts today as a spending day (matches Actual fork)', () => {
    expect(daysRemainingInMonth(utcDate(2026, 5, 1), utcDate(2026, 5, 1))).toBe(31);
    expect(daysRemainingInMonth(utcDate(2026, 5, 1), utcDate(2026, 5, 31))).toBe(1);
    expect(daysRemainingInMonth(utcDate(2026, 5, 1), utcDate(2026, 5, 15))).toBe(17);
  });
  it('returns full month for future months', () => {
    expect(daysRemainingInMonth(utcDate(2026, 6, 1), utcDate(2026, 5, 15))).toBe(30);
  });
  it('returns 0 for past months', () => {
    expect(daysRemainingInMonth(utcDate(2026, 4, 1), utcDate(2026, 5, 15))).toBe(0);
  });
});

describe('resolveMonthlyBudget', () => {
  it('returns default when no override', () => {
    expect(resolveMonthlyBudget(20000, null)).toBe(20000);
    expect(resolveMonthlyBudget(20000, undefined)).toBe(20000);
  });
  it('returns override when present (including 0)', () => {
    expect(resolveMonthlyBudget(20000, 25000)).toBe(25000);
    expect(resolveMonthlyBudget(20000, 0)).toBe(0);
  });
});

describe('prorateForFirstMonth', () => {
  it('pro-rates the signup month', () => {
    const result = prorateForFirstMonth(20000, utcDate(2026, 5, 1), utcDate(2026, 5, 15));
    expect(result).toBe(Math.round((20000 * 17) / 31));
  });
  it('returns full amount when month != signup month', () => {
    expect(
      prorateForFirstMonth(20000, utcDate(2026, 6, 1), utcDate(2026, 5, 15)),
    ).toBe(20000);
  });
  it('returns full amount on the 1st of signup month', () => {
    expect(
      prorateForFirstMonth(20000, utcDate(2026, 5, 1), utcDate(2026, 5, 1)),
    ).toBe(20000);
  });
});

describe('categoryRemaining', () => {
  it('subtracts spend from budget', () => {
    expect(categoryRemaining(20000, 5000)).toBe(15000);
  });
  it('returns negative when overspent', () => {
    expect(categoryRemaining(20000, 25000)).toBe(-5000);
  });
});

describe('categoryDailyAvg', () => {
  // Plan verification case 4: Groceries default £200, spent £50 by day 10 of 31-day month.
  // remaining = £150, days remaining = 22, daily-avg = £150/22 = £6.8181...
  it('matches plan verification case 4', () => {
    const budget = 20000;
    const spent = 5000;
    const today = utcDate(2026, 5, 10);
    const month = utcDate(2026, 5, 1);
    const dr = daysRemainingInMonth(month, today);
    expect(dr).toBe(22);
    expect(categoryDailyAvg(budget, spent, dr)).toBeCloseTo(15000 / 22, 4);
  });

  it('floors at 0 when overspent (no negative allowance)', () => {
    expect(categoryDailyAvg(20000, 25000, 10)).toBe(0);
  });

  it('returns 0 when no days remain (avoids div-by-zero)', () => {
    expect(categoryDailyAvg(20000, 5000, 0)).toBe(0);
  });

  it('under-spend pleasure: daily-avg climbs as you stay under pace', () => {
    // £200 budget, 30-day month. Expected pace on day 10 = £6.67 spent so far.
    // If you've spent only £30 (under pace), remaining £170 / 21 days = £8.10.
    // If you've spent £50 (above £6.67 pace), remaining £150 / 21 days = £7.14.
    const budget = 20000;
    const month = utcDate(2026, 6, 1); // 30 days
    const today = utcDate(2026, 6, 10);
    const dr = daysRemainingInMonth(month, today);
    expect(dr).toBe(21);
    const underPace = categoryDailyAvg(budget, 3000, dr);
    const overPace = categoryDailyAvg(budget, 5000, dr);
    expect(underPace).toBeGreaterThan(overPace);
  });
});

describe('categorySavings', () => {
  it('positive when under budget', () => {
    expect(categorySavings(20000, 15000)).toBe(5000);
  });
  it('negative when over budget', () => {
    expect(categorySavings(20000, 22000)).toBe(-2000);
  });
});

describe('monthly independence (the headline fix — no carryover)', () => {
  // Plan verification case 5: under-spend in January MUST NOT affect February's budget.
  // This is the contract: month math takes only this month's budget and this month's spend.
  // There is no API to pass "last month's surplus" — by design.
  it('February budget is independent of January under-spend', () => {
    const janBudget = 20000;
    const janSpent = 15000;
    expect(categorySavings(janBudget, janSpent)).toBe(5000); // £50 saved in Jan
    // February: default £200, spent £0 on day 1 of Feb (28 days)
    const febBudget = 20000;
    const febSpent = 0;
    const febDays = daysRemainingInMonth(utcDate(2026, 2, 1), utcDate(2026, 2, 1));
    expect(febDays).toBe(28);
    expect(categoryDailyAvg(febBudget, febSpent, febDays)).toBeCloseTo(20000 / 28, 4);
    // Crucially: not 250/28. £50 from Jan does NOT bleed in.
  });
  it('February budget is independent of January over-spend', () => {
    const janBudget = 20000;
    const janSpent = 23000;
    expect(categorySavings(janBudget, janSpent)).toBe(-3000); // £30 over in Jan
    const febBudget = 20000;
    const febSpent = 0;
    const febDays = 28;
    // February starts at £200, not £170.
    expect(categoryDailyAvg(febBudget, febSpent, febDays)).toBeCloseTo(20000 / 28, 4);
  });
});

describe('isSameMonth', () => {
  it('same month different day → true', () => {
    expect(isSameMonth(utcDate(2026, 5, 1), utcDate(2026, 5, 31))).toBe(true);
  });
  it('different month → false', () => {
    expect(isSameMonth(utcDate(2026, 5, 31), utcDate(2026, 6, 1))).toBe(false);
  });
});

describe('budgetedSpend (covered from another account)', () => {
  it('ordinary spend draws the budget down in full', () => {
    expect(budgetedSpend(4999, 0)).toBe(4999);
  });

  it('fully covered spend draws nothing down', () => {
    // A subscription: £49.99 spent, £49.99 moved in from an investment
    // account to pay for it. The envelope was never really used.
    expect(budgetedSpend(4999, 4999)).toBe(0);
  });

  it('partly covered spend draws down only the uncovered part', () => {
    // £120 of subscriptions this month, £49.99 of it covered.
    expect(budgetedSpend(12000, 4999)).toBe(7001);
  });

  it('clamps at zero if covered somehow exceeds spent', () => {
    expect(budgetedSpend(4999, 12000)).toBe(0);
  });

  it('a covered spend leaves the category exactly where it started', () => {
    const budget = 2000; // £20 Subscriptions envelope
    const spent = budgetedSpend(4999, 4999);
    expect(categoryRemaining(budget, spent)).toBe(budget);
    expect(categorySavings(budget, spent)).toBe(budget);
    expect(categoryDailyAvg(budget, spent, 10)).toBeCloseTo(200, 4);
  });

  it('an uncovered spend of the same size blows the envelope', () => {
    const budget = 2000;
    const spent = budgetedSpend(4999, 0);
    expect(categoryRemaining(budget, spent)).toBe(-2999);
    // Daily-avg floors at 0 once over — it never goes negative.
    expect(categoryDailyAvg(budget, spent, 10)).toBe(0);
  });
});

describe('playFromBalance — Play measured from the real balance', () => {
  it('is the balance once bills and un-moved allocations come off', () => {
    // £1,200 in the account, £400 of bills left to pay, £300 of savings not yet
    // moved out → £500 genuinely free to spend.
    expect(
      playFromBalance({
        spendableBalanceMinor:120000,
        remainingExpensesMinor: 40000,
        untransferredAllocationsMinor: 30000,
      }),
    ).toBe(50000);
  });

  it('does not change when an allocation is actually moved out', () => {
    // Before moving: balance still holds the £300, so it's subtracted.
    const before = playFromBalance({
      spendableBalanceMinor:120000,
      remainingExpensesMinor: 40000,
      untransferredAllocationsMinor: 30000,
    });
    // After moving: the £300 has left the account, so the term goes to zero.
    // This is what stops the two halves double-counting.
    const after = playFromBalance({
      spendableBalanceMinor:90000,
      remainingExpensesMinor: 40000,
      untransferredAllocationsMinor: 0,
    });
    expect(after).toBe(before);
  });

  it('falls by exactly what a spend removed from the account', () => {
    // A £25 spend on a from-Play category reduces the balance and nothing else.
    expect(
      playFromBalance({
        spendableBalanceMinor:120000 - 2500,
        remainingExpensesMinor: 40000,
        untransferredAllocationsMinor: 30000,
      }),
    ).toBe(50000 - 2500);
  });

  it('a bill being paid leaves Play unchanged — balance and bills fall together', () => {
    // Paying £150 of a bill: the account drops £150 and so does what's left to
    // pay, so the money free for anything else is untouched.
    expect(
      playFromBalance({
        spendableBalanceMinor:120000 - 15000,
        remainingExpensesMinor: 40000 - 15000,
        untransferredAllocationsMinor: 30000,
      }),
    ).toBe(50000);
  });

  it('goes negative honestly when the bills exceed what is there', () => {
    expect(
      playFromBalance({
        spendableBalanceMinor:30000,
        remainingExpensesMinor: 40000,
        untransferredAllocationsMinor: 0,
      }),
    ).toBe(-10000);
  });
});

describe('remainingExpense — what a category still has to spend', () => {
  it('is budget minus spend while the envelope holds', () => {
    expect(remainingExpense(50000, 20000)).toBe(30000);
  });

  it('floors at zero once overspent', () => {
    // An overspend has already left the account balance. Letting this go
    // negative would add it back as spendable, which is exactly backwards.
    expect(remainingExpense(50000, 65000)).toBe(0);
  });

  it('is the whole budget when nothing has been spent', () => {
    expect(remainingExpense(50000, 0)).toBe(50000);
  });
});
