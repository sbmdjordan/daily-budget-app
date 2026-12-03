/**
 * Pay-cycle math. Pure functions, no DB.
 *
 * Play money is a pot created at payday and drawn down until the *next* payday
 * replaces it — so it must be measured over the pay cycle, never the calendar
 * month. Before this existed, from-Play spend was summed over the calendar
 * month, so at midnight on the 1st the spend side dropped to zero and Play
 * money left snapped back up to the full pot even though no pay had arrived.
 *
 * The cycle is anchored on `users.lastPaydayAt` — it turns over only when the
 * user records a payday, never on a date. Category envelopes deliberately stay
 * monthly (see math.ts): bills really are monthly, and "each month is
 * independent" is a design rule, not an accident.
 */
import { daysInMonth } from './math';

/** Midnight UTC on the same calendar day. */
function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** Whole days between two instants, by calendar day. Negative if `to` precedes `from`. */
export function daysBetween(from: Date, to: Date): number {
  return Math.round(
    (startOfUtcDay(to).getTime() - startOfUtcDay(from).getTime()) / 86_400_000,
  );
}

/**
 * Estimated next payday: one calendar month on from the last recorded one.
 *
 * The app never learns a real pay date — it only knows when the user last said
 * "I've been paid" — so this is an estimate, used solely to work out how many
 * days the current pot has to last. Clamped to the end of a shorter month, so
 * a payday on the 31st lands on the 28th/29th of February rather than spilling
 * into March.
 */
export function nextPaydayEstimate(lastPaydayAt: Date): Date {
  const year = lastPaydayAt.getUTCFullYear();
  const m0 = lastPaydayAt.getUTCMonth();
  const day = lastPaydayAt.getUTCDate();
  // daysInMonth handles the December rollover: month index 12 → January.
  const lastDayOfNext = daysInMonth(year, m0 + 1);
  return new Date(Date.UTC(year, m0 + 1, Math.min(day, lastDayOfNext)));
}

/**
 * Days left in the pay cycle as of `today`. Today counts as a spending day, so
 * the day before payday returns 1 — matching `daysRemainingInMonth`.
 *
 * Returns 0 once the estimated payday has passed with no new one logged. That's
 * the honest signal that a payday is due, and it makes the daily average fall
 * back to 0 rather than dividing the pot by a stale day count.
 */
export function daysRemainingInCycle(nextPayday: Date, today: Date): number {
  return Math.max(0, daysBetween(today, nextPayday));
}

/** Whole days the current cycle has been running. 0 on payday itself. */
export function daysSincePayday(lastPaydayAt: Date, today: Date): number {
  return Math.max(0, daysBetween(lastPaydayAt, today));
}
