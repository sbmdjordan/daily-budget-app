import { describe, expect, it } from 'vitest';
import {
  isValidTimeZone,
  shiftYmd,
  todayInZone,
  toYmd,
  utcDayKey,
  ymdToInstantIn,
} from './date';

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const utcAt = (y: number, m: number, d: number, h: number) =>
  new Date(Date.UTC(y, m - 1, d, h));

const TOKYO = 'Asia/Tokyo'; // UTC+9, no DST
const LONDON = 'Europe/London'; // UTC+0/+1
const NEW_YORK = 'America/New_York'; // UTC-5/-4

describe('toYmd', () => {
  it('formats as YYYY-MM-DD', () => {
    expect(toYmd(utc(2026, 7, 28), LONDON)).toBe('2026-07-28');
  });

  // A payday tapped at 23:00 and the income row it anchors must agree on the
  // date, or the pay-cycle window starts a day out from the money.
  it('ignores the time of day, so a payday logged at any hour is that date', () => {
    expect(toYmd(utcAt(2026, 7, 28, 23), 'UTC')).toBe('2026-07-28');
    expect(toYmd(utcAt(2026, 7, 28, 0), 'UTC')).toBe('2026-07-28');
  });

  // The bug this module was rewritten for: a spend logged at 8am in
  // Tokyo, which is 23:00 the previous day in UTC, and it filed under
  // yesterday.
  it('gives the local day, not the UTC day, east of UTC', () => {
    const eightAmTokyo = utcAt(2026, 9, 21, 23); // 22 Sept, 08:00 in Tokyo
    expect(toYmd(eightAmTokyo, TOKYO)).toBe('2026-09-22');
    expect(toYmd(eightAmTokyo, 'UTC')).toBe('2026-09-21');
  });

  // The same failure mirrored: late evening in New York is already tomorrow
  // in UTC.
  it('gives the local day, not the UTC day, west of UTC', () => {
    const ninePmNewYork = utcAt(2026, 9, 23, 1); // 22 Sept, 21:00 in New York
    expect(toYmd(ninePmNewYork, NEW_YORK)).toBe('2026-09-22');
    expect(toYmd(ninePmNewYork, 'UTC')).toBe('2026-09-23');
  });

  it('pads single-digit months and days', () => {
    expect(toYmd(utcAt(2026, 1, 5, 12), LONDON)).toBe('2026-01-05');
  });

  it('follows daylight saving', () => {
    // 30 March 2026 00:30 UTC is 01:30 BST — still the 30th in London.
    expect(toYmd(new Date('2026-03-30T00:30:00Z'), LONDON)).toBe('2026-03-30');
    // 31 December 23:30 UTC is already the 1st in Tokyo.
    expect(toYmd(new Date('2026-12-31T23:30:00Z'), TOKYO)).toBe('2027-01-01');
  });
});

describe('utcDayKey', () => {
  // Month starts are calendar days wearing a Date costume. Re-reading one in a
  // zone behind UTC would shift the whole month back a day.
  it('reads a UTC-midnight date back unchanged', () => {
    expect(utcDayKey(utc(2026, 9, 1))).toBe('2026-09-01');
    expect(utcDayKey(utc(2026, 12, 31))).toBe('2026-12-31');
  });
});

describe('todayInZone', () => {
  it('anchors the local day at UTC midnight, so UTC day maths stays correct', () => {
    const today = todayInZone(TOKYO);
    expect(utcDayKey(today)).toBe(toYmd(new Date(), TOKYO));
    expect(today.getUTCHours()).toBe(0);
  });
});

describe('ymdToInstantIn', () => {
  // `users.lastPaydayAt` is a timestamp holding a calendar day. If the round
  // trip loses a day, the pay cycle starts on the wrong date.
  it('round-trips through toYmd in the same zone', () => {
    for (const tz of [TOKYO, LONDON, NEW_YORK, 'UTC', 'Pacific/Auckland']) {
      for (const ymd of ['2026-01-01', '2026-03-29', '2026-07-28', '2026-12-31']) {
        expect(toYmd(ymdToInstantIn(ymd, tz), tz)).toBe(ymd);
      }
    }
  });

  // What the old `new Date(`${ymd}T00:00:00Z`)` got wrong.
  it('lands on the right local day west of UTC, where UTC midnight does not', () => {
    expect(toYmd(new Date('2026-07-28T00:00:00Z'), NEW_YORK)).toBe('2026-07-27');
    expect(toYmd(ymdToInstantIn('2026-07-28', NEW_YORK), NEW_YORK)).toBe('2026-07-28');
  });

  // `nextPaydayEstimate` and `daysBetween` read UTC fields off this value.
  it('stays on the same UTC day for the zones in use', () => {
    for (const tz of [TOKYO, LONDON, NEW_YORK, 'UTC']) {
      expect(utcDayKey(ymdToInstantIn('2026-07-28', tz))).toBe('2026-07-28');
    }
  });
});

describe('isValidTimeZone', () => {
  it('accepts real IANA names', () => {
    expect(isValidTimeZone('Asia/Tokyo')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
  });

  // A bad value reaching the column would throw from inside every budget
  // query at once, so nothing unrecognised may be stored.
  it('rejects anything that is not one', () => {
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone(null)).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
    expect(isValidTimeZone(42)).toBe(false);
    expect(isValidTimeZone('A'.repeat(200))).toBe(false);
  });
});

describe('shiftYmd', () => {
  it('moves forward and backward by whole days', () => {
    expect(shiftYmd('2026-07-28', 7)).toBe('2026-08-04');
    expect(shiftYmd('2026-08-04', -7)).toBe('2026-07-28');
  });

  it('crosses month and year boundaries', () => {
    expect(shiftYmd('2026-08-01', -1)).toBe('2026-07-31');
    expect(shiftYmd('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('handles a leap day', () => {
    expect(shiftYmd('2028-02-28', 1)).toBe('2028-02-29');
  });
});
