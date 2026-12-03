/**
 * Dates as `YYYY-MM-DD`, in the user's own time zone.
 *
 * Every date the app stores — a transaction's `date`, a budget override's
 * `month`, the day a pay cycle starts — is a plain calendar day, not an
 * instant. Deriving them all from one place is what keeps a payday timestamp
 * and the income row it anchors agreeing on which day it was; when these
 * conversions were scattered, a payday stamped at 23:00 and its transaction
 * could land on different dates.
 *
 * **Two different things are being converted here, and conflating them is the
 * bug this module exists to prevent.**
 *
 *  - An **instant** (`new Date()`, `users.lastPaydayAt`, Monzo's `created`) is
 *    a moment in time. Which calendar day it falls on depends entirely on where
 *    you are standing, so turning one into `YYYY-MM-DD` *requires* a zone —
 *    hence `timeZone` is a mandatory argument on `toYmd` and `todayYmd`.
 *  - A **calendar day already pinned to UTC midnight** (`firstOfMonth`, a
 *    `Date.UTC(...)` literal in a test) is not an instant at all; it is a day
 *    wearing a `Date` costume. Re-interpreting one in a zone would shift it.
 *    Those use `utcDayKey`, which takes no zone on purpose.
 *
 * Everything the app stored before this module became zone-aware was computed
 * in UTC. Those rows are plain `YYYY-MM-DD` strings and are left exactly as
 * they are — the zone only decides what gets written next, and which day the
 * UI calls "Today".
 */

/** Used when a user has no usable zone stored. Matches the `users.timezone` column default. */
export const DEFAULT_TIME_ZONE = 'Europe/London';

/**
 * `Intl.DateTimeFormat` is expensive to construct and Monzo sync builds one per
 * transaction otherwise. Keyed by zone; there is only ever one per user.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timeZone, fmt);
  }
  return fmt;
}

/**
 * Does the runtime recognise this IANA zone name?
 *
 * Anything reaching the database has to pass this. A bad zone would otherwise
 * throw a `RangeError` from deep inside a budget query — on every screen, for
 * as long as the bad value sat in the row.
 */
export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== 'string' || timeZone.length === 0 || timeZone.length > 64) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The calendar day an **instant** falls on in `timeZone`, as `YYYY-MM-DD`.
 *
 * `timeZone` is required and has no default. An instant has no calendar day of
 * its own, and quietly assuming UTC is what put an 8am Tokyo purchase on
 * yesterday's date.
 */
export function toYmd(d: Date, timeZone: string): string {
  const parts = formatterFor(timeZone).formatToParts(d);
  let y = '';
  let m = '';
  let day = '';
  for (const p of parts) {
    if (p.type === 'year') y = p.value;
    else if (p.type === 'month') m = p.value;
    else if (p.type === 'day') day = p.value;
  }
  return `${y}-${m}-${day}`;
}

/** Today as `YYYY-MM-DD` in `timeZone`. */
export function todayYmd(timeZone: string): string {
  return toYmd(new Date(), timeZone);
}

/**
 * `YYYY-MM-DD` for a `Date` that already **encodes** a calendar day at UTC
 * midnight — a month start, a `Date.UTC(...)` test fixture. Not for instants:
 * use `toYmd`.
 */
export function utcDayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** A `YYYY-MM-DD` as the UTC-midnight `Date` that encodes it. */
export function ymdToDate(ymd: string): Date {
  return new Date(`${ymd}T00:00:00Z`);
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** The zone's UTC offset in milliseconds at a given instant. Handles DST. */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  let fmt = offsetFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      hourCycle: 'h23',
    });
    offsetFormatters.set(timeZone, fmt);
  }
  const p: Record<string, number> = {};
  for (const part of fmt.formatToParts(instant)) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  // Read the zone's wall clock back as if it were UTC; the gap is the offset.
  const asIfUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  return asIfUtc - instant.getTime();
}

/**
 * The instant at **midday** on `ymd` in `timeZone`.
 *
 * For storing a calendar day in a `timestamp` column such as
 * `users.lastPaydayAt`, so that reading it back with `toYmd(…, timeZone)`
 * returns the same day it went in as. Storing UTC midnight instead round-trips
 * only for zones at or ahead of UTC — behind it, midnight UTC is still the
 * previous evening locally, and the pay cycle would start a day early.
 *
 * Midday rather than midnight because no zone's DST shift is large enough to
 * push midday onto a different calendar day, which a midnight anchor can hit.
 * The one remaining edge is a zone at least 12 hours from UTC, where local
 * midday falls on a different *UTC* day — `nextPaydayEstimate` reads UTC fields
 * off this value, so it would be a day out there. No such zone is in use.
 */
export function ymdToInstantIn(ymd: string, timeZone: string): Date {
  const middayUtc = new Date(`${ymd}T12:00:00Z`);
  return new Date(middayUtc.getTime() - zoneOffsetMs(middayUtc, timeZone));
}

/**
 * Today in `timeZone`, as a UTC-midnight `Date`.
 *
 * The day-counting math (`daysRemainingInMonth`, `daysBetween`, `monthKey`)
 * reads `Date` fields with UTC accessors, so handing it a raw `new Date()` made
 * every one of those answers UTC's. Anchoring the *local* day to UTC midnight
 * lets all of that arithmetic stay exactly as it is and be right.
 */
export function todayInZone(timeZone: string): Date {
  return ymdToDate(todayYmd(timeZone));
}

/** Move a `YYYY-MM-DD` by whole days. Negative goes backwards. */
export function shiftYmd(ymd: string, days: number): string {
  const d = ymdToDate(ymd);
  d.setUTCDate(d.getUTCDate() + days);
  return utcDayKey(d);
}

/** Matches the `YYYY-MM-DD` shape the app stores dates in. */
export const YMD_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
