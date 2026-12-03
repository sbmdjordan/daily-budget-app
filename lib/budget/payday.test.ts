import { describe, expect, it } from 'vitest';
import {
  computePayday,
  looksLikePay,
  resolveSplit,
  maxBucketAmount,
  setAsideAboveBaseline,
  splitBase,
  splitExcess,
  type PaydayInput,
} from './payday';

const baseInput = (overrides: Partial<PaydayInput> = {}): PaydayInput => ({
  payMinor: 300000, // £3000
  expensesMinor: 200000, // £2000
  investPercent: 10,
  givePercent: 10,
  selfInvestPercent: 10,
  hasCcDebt: false,
  debtPercent: 20,
  selfEmployed: false,
  taxPercent: 0,
  ...overrides,
});

describe('computePayday — buckets', () => {
  it('three 10% buckets off gross + expenses, remainder is play', () => {
    const r = computePayday(baseInput());
    expect(r.debtMinor).toBe(0);
    expect(r.investMinor).toBe(30000); // £300
    expect(r.giveMinor).toBe(30000); // £300
    expect(r.selfInvestMinor).toBe(30000); // £300
    expect(r.taxMinor).toBe(0);
    expect(r.expensesMinor).toBe(200000);
    // 3000 − 300 − 300 − 300 − 2000 = 100
    expect(r.playMinor).toBe(10000); // £100
    expect(r.adjustment).toBeUndefined();
  });

  it('debt bucket subtracts only when hasCcDebt = true', () => {
    expect(
      computePayday(baseInput({ payMinor: 200000, expensesMinor: 0, hasCcDebt: true }))
        .debtMinor,
    ).toBe(40000); // 20% of £2000
    expect(
      computePayday(baseInput({ payMinor: 200000, expensesMinor: 0, hasCcDebt: false }))
        .debtMinor,
    ).toBe(0);
  });

  it('tax bucket subtracts only when selfEmployed = true', () => {
    expect(
      computePayday(
        baseInput({ payMinor: 200000, expensesMinor: 0, selfEmployed: true, taxPercent: 30 }),
      ).taxMinor,
    ).toBe(60000);
    expect(
      computePayday(
        baseInput({ payMinor: 200000, expensesMinor: 0, selfEmployed: false, taxPercent: 30 }),
      ).taxMinor,
    ).toBe(0);
  });

  it('all percentages apply to gross pay, not the remainder', () => {
    const r = computePayday(
      baseInput({
        payMinor: 200000,
        expensesMinor: 0,
        hasCcDebt: true,
        debtPercent: 20,
        selfEmployed: true,
        taxPercent: 30,
      }),
    );
    expect(r.debtMinor).toBe(40000); // 20%
    expect(r.taxMinor).toBe(60000); // 30%
    expect(r.investMinor).toBe(20000); // 10%
    expect(r.giveMinor).toBe(20000); // 10%
    expect(r.selfInvestMinor).toBe(20000); // 10%
    // 2000 − 400 − 600 − 200 − 200 − 200 = 400
    expect(r.playMinor).toBe(40000);
    expect(r.adjustment).toBeUndefined();
  });
});

describe('computePayday — auto-trim when play is negative', () => {
  it('trims the three buckets uniformly to the first step that clears the red', () => {
    // £2000 pay, £1500 reserved, no debt/tax. At 10/10/10 play = -£100.
    // 9/9/9 → -£40; 8/8/8 → +£20. So it lands on 8/8/8.
    const r = computePayday(baseInput({ payMinor: 200000, expensesMinor: 150000 }));
    expect(r.adjustment).toBeDefined();
    expect(r.adjustment).toMatchObject({
      effectiveInvestPercent: 8,
      effectiveGivePercent: 8,
      effectiveSelfInvestPercent: 8,
      stillNegative: false,
    });
    expect(r.investMinor).toBe(16000);
    expect(r.giveMinor).toBe(16000);
    expect(r.selfInvestMinor).toBe(16000);
    expect(r.playMinor).toBe(2000); // £20, no longer negative
    expect(r.playMinor).toBeGreaterThanOrEqual(0);
  });

  it('reduces by equal steps even when buckets start at different percentages, flooring at 0', () => {
    // invest 10, give 1, self 10; £2000 pay, £1750 reserved.
    // Lands on decrement 4 → 6 / 0 / 6 (give floored at 0), play = £10.
    const r = computePayday(
      baseInput({
        payMinor: 200000,
        expensesMinor: 175000,
        investPercent: 10,
        givePercent: 1,
        selfInvestPercent: 10,
      }),
    );
    expect(r.adjustment).toMatchObject({
      effectiveInvestPercent: 6,
      effectiveGivePercent: 0,
      effectiveSelfInvestPercent: 6,
      stillNegative: false,
    });
    expect(r.playMinor).toBeGreaterThanOrEqual(0);
  });

  it('flags stillNegative when even 0/0/0 cannot cover the essentials', () => {
    // £1000 pay, £1200 reserved. No buckets can fix a genuine shortfall.
    const r = computePayday(baseInput({ payMinor: 100000, expensesMinor: 120000 }));
    expect(r.adjustment).toMatchObject({
      effectiveInvestPercent: 0,
      effectiveGivePercent: 0,
      effectiveSelfInvestPercent: 0,
      stillNegative: true,
    });
    expect(r.investMinor).toBe(0);
    expect(r.giveMinor).toBe(0);
    expect(r.selfInvestMinor).toBe(0);
    expect(r.playMinor).toBe(-20000); // honest −£200
  });

  it('no adjustment when play is already non-negative', () => {
    const r = computePayday(baseInput({ payMinor: 300000, expensesMinor: 100000 }));
    expect(r.playMinor).toBeGreaterThanOrEqual(0);
    expect(r.adjustment).toBeUndefined();
  });
});

describe('computePayday — rounding + invariant', () => {
  it('rounds each bucket to the nearest pence', () => {
    const r = computePayday(baseInput({ payMinor: 10007, expensesMinor: 0 }));
    expect(r.investMinor).toBe(1001); // 10% of £100.07 = £10.007 → £10.01
    expect(r.giveMinor).toBe(1001);
    expect(r.selfInvestMinor).toBe(1001);
  });

  it('buckets + expenses + play always sum back to pay (residual invariant)', () => {
    const r = computePayday(
      baseInput({
        payMinor: 333333,
        expensesMinor: 100000,
        hasCcDebt: true,
        debtPercent: 20,
        selfEmployed: true,
        taxPercent: 30,
      }),
    );
    expect(
      r.debtMinor +
        r.taxMinor +
        r.investMinor +
        r.giveMinor +
        r.selfInvestMinor +
        r.expensesMinor +
        r.playMinor,
    ).toBe(333333);
  });
});

describe('resolveSplit — overrides, Play absorbs the difference', () => {
  // £3000 pay, £2000 reserved, 10/10/10 → invest/give/self £300 each, Play £100.
  const base = computePayday(baseInput());

  it('no overrides → matches the computed split', () => {
    const r = resolveSplit(base, {}, 300000);
    expect(r.investMinor).toBe(30000);
    expect(r.playMinor).toBe(10000);
  });

  it('lowering a bucket sends the spare to Play', () => {
    const r = resolveSplit(base, { invest: 20000 }, 300000); // £300 → £200
    expect(r.investMinor).toBe(20000);
    expect(r.playMinor).toBe(20000); // Play £100 → £200
  });

  it('raising a bucket pulls it out of Play', () => {
    const r = resolveSplit(base, { invest: 35000 }, 300000); // £300 → £350
    expect(r.investMinor).toBe(35000);
    expect(r.playMinor).toBe(5000); // Play £100 → £50
  });

  it('total always conserves: every bucket + reserved + play = pay', () => {
    const r = resolveSplit(base, { invest: 12345, give: 6789 }, 300000);
    expect(
      r.debtMinor +
        r.taxMinor +
        r.investMinor +
        r.giveMinor +
        r.selfInvestMinor +
        r.expensesMinor +
        r.playMinor,
    ).toBe(300000);
  });

  it('maxBucketAmount = current bucket + Play left (the over-allocation ceiling)', () => {
    const r = resolveSplit(base, {}, 300000); // invest £300, Play £100
    // Can raise invest up to £300 + £100 = £400 before Play hits zero.
    expect(maxBucketAmount(r, 'invest')).toBe(40000);
    // After raising invest to its max, there's no room left to raise give.
    const r2 = resolveSplit(base, { invest: 40000 }, 300000);
    expect(r2.playMinor).toBe(0);
    expect(maxBucketAmount(r2, 'give')).toBe(30000); // give £300 + £0 Play
  });
});

describe('looksLikePay — which income the app offers as "was this your pay?"', () => {
  const LAST_PAY = 250000; // £2,500

  it('accepts pay at, above, and moderately below the last one', () => {
    expect(looksLikePay(250000, LAST_PAY)).toBe(true); // same again
    expect(looksLikePay(310000, LAST_PAY)).toBe(true); // a bonus month
    expect(looksLikePay(180000, LAST_PAY)).toBe(true); // a short month
  });

  it('accepts exactly half — the boundary is inclusive', () => {
    expect(looksLikePay(125000, LAST_PAY)).toBe(true);
    expect(looksLikePay(124999, LAST_PAY)).toBe(false);
  });

  it('ignores the small incoming money that bank sync now surfaces', () => {
    // Every refund and repayment arrives as an `income` row. Offering these
    // would make the prompt noise, which is the thing that gets ignored.
    expect(looksLikePay(1299, LAST_PAY)).toBe(false); // a refund
    expect(looksLikePay(2000, LAST_PAY)).toBe(false); // splitting a bill
  });

  it('offers anything when there is no previous pay to judge against', () => {
    // First-ever payday: the app has no scale, so the user picks from the list
    // rather than the app filtering on a number it cannot know.
    expect(looksLikePay(1299, null)).toBe(true);
    expect(looksLikePay(250000, null)).toBe(true);
    expect(looksLikePay(1299, 0)).toBe(true);
  });

  it('never offers zero or negative amounts', () => {
    expect(looksLikePay(0, LAST_PAY)).toBe(false);
    expect(looksLikePay(0, null)).toBe(false);
    expect(looksLikePay(-5000, null)).toBe(false);
  });
});

describe('splitBase — a deposit carrying a reimbursement', () => {
  // An example deposit: £2,300.00 of pay plus £200.00 of expenses reimbursed
  // onto the credit card that paid them, landing as one transfer.
  const GROSS = 250000;
  const REIMBURSEMENT = 20000;

  it('takes the reimbursement off before anything is split', () => {
    expect(splitBase(GROSS, REIMBURSEMENT)).toBe(230000);
  });

  it('stops the savings buckets being calculated on money that was never income', () => {
    const withReimbursement = computePayday(
      baseInput({ payMinor: splitBase(GROSS, REIMBURSEMENT), expensesMinor: 0 }),
    );
    const onTheGross = computePayday(baseInput({ payMinor: GROSS, expensesMinor: 0 }));

    // 10% of £200.00 per bucket, three buckets — real money over-allocated.
    expect(onTheGross.investMinor - withReimbursement.investMinor).toBe(2000);
    expect(withReimbursement.investMinor).toBe(23000);
  });

  it('is a no-op when there is no reimbursement, which is most paydays', () => {
    expect(splitBase(GROSS, 0)).toBe(GROSS);
  });

  it('refuses to go negative when the reimbursement is larger than the pay', () => {
    // Would otherwise drive every percentage bucket negative.
    expect(splitBase(50000, 80000)).toBe(0);
  });

  it('ignores a negative reimbursement rather than inflating the base', () => {
    expect(splitBase(GROSS, -5000)).toBe(GROSS);
  });

  it('leaves gross − base equal to what was actually applied, which Play holds back', () => {
    // Play money subtracts this exact figure, so it must match the clamp the
    // split used — not the raw input.
    expect(GROSS - splitBase(GROSS, REIMBURSEMENT)).toBe(REIMBURSEMENT);
    expect(50000 - splitBase(50000, 80000)).toBe(50000);
  });
});

describe('setAsideAboveBaseline — pay above the pre-rise baseline', () => {
  const BASELINE = 250000; // £2,500.00
  const RISEN = 280000; // £2,800.00

  it('puts only the excess aside', () => {
    expect(setAsideAboveBaseline(RISEN, BASELINE)).toBe(30000);
  });

  it('is off with no baseline', () => {
    expect(setAsideAboveBaseline(RISEN, null)).toBe(0);
    expect(setAsideAboveBaseline(RISEN, 0)).toBe(0);
  });

  it('sets nothing aside at or below the baseline', () => {
    expect(setAsideAboveBaseline(BASELINE, BASELINE)).toBe(0);
    expect(setAsideAboveBaseline(200000, BASELINE)).toBe(0);
  });

  it('sizes the percentages to the baseline, not the new pay', () => {
    const aside = setAsideAboveBaseline(RISEN, BASELINE);
    const split = computePayday(
      baseInput({ payMinor: RISEN - aside, expensesMinor: 0 }),
    );
    const old = computePayday(baseInput({ payMinor: BASELINE, expensesMinor: 0 }));
    expect(split).toEqual(old);
    // Everything adds back to what landed: buckets + play + set-aside.
    expect(
      split.investMinor + split.giveMinor + split.selfInvestMinor + split.playMinor + aside,
    ).toBe(RISEN);
  });
});

describe('tax on a pay rise — owed on the full pay', () => {
  const BASELINE = 250000;
  const PAY = 280000;
  const EXCESS = PAY - BASELINE; // 30000
  const tax = { selfEmployed: true, taxPercent: 20 };

  it('splitExcess takes the tax out of the excess', () => {
    expect(splitExcess(EXCESS, true, 20)).toEqual({ taxMinor: 6000, keepMinor: 24000 });
    expect(splitExcess(EXCESS, false, 20)).toEqual({ taxMinor: 0, keepMinor: EXCESS });
  });

  it('tax is 20% of the full pay; other buckets stay on the baseline', () => {
    const r = computePayday(
      baseInput({ payMinor: BASELINE, expensesMinor: 0, taxExcessMinor: EXCESS, ...tax }),
    );
    expect(r.taxMinor).toBe(56000); // 20% of £2,800.00
    expect(r.investMinor).toBe(25000); // 10% of £2,500.00
  });

  it('Play is the same as on the old pay — the extra tax comes out of the rise', () => {
    const withRise = computePayday(
      baseInput({ payMinor: BASELINE, expensesMinor: 0, taxExcessMinor: EXCESS, ...tax }),
    );
    const before = computePayday(baseInput({ payMinor: BASELINE, expensesMinor: 0, ...tax }));
    expect(withRise.playMinor).toBe(before.playMinor);
    // Every part adds back to what landed.
    const { keepMinor } = splitExcess(EXCESS, true, 20);
    expect(
      withRise.taxMinor +
        withRise.investMinor +
        withRise.giveMinor +
        withRise.selfInvestMinor +
        withRise.playMinor +
        keepMinor,
    ).toBe(PAY);
  });

  it('resolveSplit keeps Play unburdened by the tax on the rise', () => {
    const base = computePayday(
      baseInput({ payMinor: BASELINE, expensesMinor: 0, taxExcessMinor: EXCESS, ...tax }),
    );
    expect(resolveSplit(base, {}, BASELINE).playMinor).toBe(base.playMinor);
  });
});
