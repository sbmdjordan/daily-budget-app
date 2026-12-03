import { shiftYmd } from './date';

/**
 * Format pence as £X.XX (or £X if whole pounds).
 * Money is always stored in minor units; format only at the edges.
 */
const gbpFormatter = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'GBP',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const gbpFormatterPence = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'GBP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatGbp(minorOrPence: number, withPence = false): string {
  const pounds = minorOrPence / 100;
  return (withPence ? gbpFormatterPence : gbpFormatter).format(pounds);
}

/** Human month label, e.g. "May 2026". */
export function formatMonth(d: Date): string {
  return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

/** Month label for a `YYYY-MM` key, e.g. "July 2026". */
export function formatMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return formatMonth(new Date(Date.UTC(y, m - 1, 1)));
}

/** Short date label for a `YYYY-MM-DD` key, e.g. "28 Jul". */
export function formatShortDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
  });
}

/**
 * Day-group header label for a `YYYY-MM-DD` key, relative to `todayKey` (also
 * `YYYY-MM-DD`). "Today" / "Yesterday" for the two most recent dates, else the
 * weekday and day-of-month, e.g. "Saturday 12". The month/year is carried by
 * the surrounding month header, so it's intentionally omitted here.
 */
export function formatDayLabel(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return 'Today';

  // Pure string arithmetic on the caller's "today", which already carries the
  // user's zone. Going via a Date here would re-introduce UTC.
  if (dateKey === shiftYmd(todayKey, -1)) return 'Yesterday';

  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
  });
}
