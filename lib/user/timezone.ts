/**
 * The user's time zone — the thing that decides what "today" means.
 *
 * Every calendar date the app writes or labels is derived from this. It is
 * stored on `users.timezone` (IANA name, e.g. `Asia/Tokyo`) and kept in step
 * with the device by `<TimezoneSync />`, so travelling fixes itself instead of
 * needing a setting changed.
 *
 * **Reads never throw.** A zone the runtime doesn't recognise falls back to the
 * default rather than failing — an unusable value in this column would
 * otherwise take down the Budget tab, the Transactions tab and every server
 * action at once, and the app would be unusable until the row was hand-edited.
 */
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { users } from '@/lib/db/schema';
import { DEFAULT_TIME_ZONE, isValidTimeZone } from '@/lib/date';

export { DEFAULT_TIME_ZONE };

/**
 * The stored zone for `userId`, or the default if it is missing or unusable.
 *
 * One indexed primary-key lookup. Callers that already read the `users` row —
 * `getBudgetSnapshot` is the one that matters, since it runs on the screen the
 * app opens on — should select `users.timezone` there and call
 * `resolveTimeZone` instead of adding a second round trip.
 */
export async function getUserTimezone(userId: string): Promise<string> {
  const [row] = await db
    .select({ timezone: users.timezone })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return resolveTimeZone(row?.timezone);
}

/** A stored zone value made safe to use. */
export function resolveTimeZone(stored: string | null | undefined): string {
  return isValidTimeZone(stored) ? stored : DEFAULT_TIME_ZONE;
}
