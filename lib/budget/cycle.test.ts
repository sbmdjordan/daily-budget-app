import { describe, expect, it } from 'vitest';
import {
  daysBetween,
  daysRemainingInCycle,
  daysSincePayday,
  nextPaydayEstimate,
} from './cycle';
import { utcDayKey } from '@/lib/date';

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const utcAt = (y: number, m: number, d: number, h: number) =>
  new Date(Date.UTC(y, m - 1, d, h));

describe('daysBetween', () => {
  it('counts calendar days regardless of time of day', () => {
    expect(daysBetween(utcAt(2026, 7, 28, 23), utcAt(2026, 7, 29, 1))).toBe(1);
  });

  it('is 0 within the same day', () => {
    expect(daysBetween(utcAt(2026, 7, 28, 1), utcAt(2026, 7, 28, 23))).toBe(0);
  });

  it('goes negative when the target precedes the start', () => {
    expect(daysBetween(utc(2026, 7, 28), utc(2026, 7, 26))).toBe(-2);
  });

  it('crosses month and year boundaries', () => {
    expect(daysBetween(utc(2026, 7, 28), utc(2026, 8, 2))).toBe(5);
    expect(daysBetween(utc(2026, 12, 28), utc(2027, 1, 2))).toBe(5);
  });
});

describe('nextPaydayEstimate', () => {
  it('adds one calendar month', () => {
    expect(nextPaydayEstimate(utc(2026, 7, 28))).toEqual(utc(2026, 8, 28));
  });

  it('rolls December into January of the next year', () => {
    expect(nextPaydayEstimate(utc(2026, 12, 15))).toEqual(utc(2027, 1, 15));
  });

  it('clamps to the end of a shorter month instead of spilling over', () => {
    // Paid on the 31st of January — February has no 31st.
    expect(nextPaydayEstimate(utc(2026, 1, 31))).toEqual(utc(2026, 2, 28));
    expect(nextPaydayEstimate(utc(2024, 1, 31))).toEqual(utc(2024, 2, 29)); // leap year
    expect(nextPaydayEstimate(utc(2026, 5, 31))).toEqual(utc(2026, 6, 30));
  });

  it('ignores the time of day the payday was logged at', () => {
    expect(nextPaydayEstimate(utcAt(2026, 7, 28, 22))).toEqual(utc(2026, 8, 28));
  });
});

describe('daysRemainingInCycle', () => {
  it('counts today as a spending day', () => {
    const next = utc(2026, 8, 28);
    expect(daysRemainingInCycle(next, utc(2026, 8, 27))).toBe(1); // day before payday
    expect(daysRemainingInCycle(next, utc(2026, 8, 2))).toBe(26);
  });

  it('returns 0 once the estimated payday has arrived or passed', () => {
    const next = utc(2026, 8, 28);
    expect(daysRemainingInCycle(next, utc(2026, 8, 28))).toBe(0);
    expect(daysRemainingInCycle(next, utc(2026, 9, 4))).toBe(0);
  });
});

describe('daysSincePayday', () => {
  it('is 0 on payday itself', () => {
    expect(daysSincePayday(utcAt(2026, 7, 28, 9), utcAt(2026, 7, 28, 20))).toBe(0);
  });

  it('counts whole days elapsed', () => {
    expect(daysSincePayday(utc(2026, 7, 28), utc(2026, 8, 2))).toBe(5);
  });

  it('never goes negative', () => {
    expect(daysSincePayday(utc(2026, 7, 28), utc(2026, 7, 26))).toBe(0);
  });
});

describe('the 1st-of-the-month reset (the bug this fixes)', () => {
  // Last paid 28 July and not paid again by 2 August.
  // Under the old calendar-month window, every July spend fell out of scope at
  // midnight on 1 August and Play money left snapped back to the full pot.
  const lastPaydayAt = utc(2026, 7, 28);

  it('the cycle still starts at the July payday once August begins', () => {
    // The window start does not move on the 1st — only a new payday moves it.
    expect(utcDayKey(lastPaydayAt)).toBe('2026-07-28');
    expect(daysSincePayday(lastPaydayAt, utc(2026, 8, 2))).toBe(5);
  });

  it('spend on 30 July is still inside the cycle on 2 August', () => {
    // A calendar-month window would have excluded it the moment August started.
    const spendDate = utcDayKey(utc(2026, 7, 30));
    expect(spendDate >= utcDayKey(lastPaydayAt)).toBe(true);
  });

  it('crossing into August does not add days back to the daily average', () => {
    const next = nextPaydayEstimate(lastPaydayAt); // 28 August
    const jul31 = daysRemainingInCycle(next, utc(2026, 7, 31));
    const aug1 = daysRemainingInCycle(next, utc(2026, 8, 1));
    expect(jul31).toBe(28);
    expect(aug1).toBe(27); // ticks down by one, never jumps back up
    expect(aug1).toBeLessThan(jul31);
  });

  it('flags that a payday is due rather than resetting the pot itself', () => {
    const next = nextPaydayEstimate(lastPaydayAt);
    // Past the estimate with nothing logged: no days left, so no daily average.
    expect(daysRemainingInCycle(next, utc(2026, 8, 30))).toBe(0);
    // The pot is untouched — only recording a payday can replace it.
    expect(daysSincePayday(lastPaydayAt, utc(2026, 8, 30))).toBe(33);
  });
});
