'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { users } from '@/lib/db/schema';
import { isValidTimeZone } from '@/lib/date';

/**
 * Record the zone the device says it is in.
 *
 * Called by `<TimezoneSync />` on load, and only when the device disagrees with
 * what is stored. It changes no money and no existing row: dates already
 * written stay as they are, and this only decides which day the app writes and
 * labels next. That is why it is safe to let the device set it without asking.
 *
 * An unrecognised zone is rejected rather than stored. A bad value here would
 * break every screen at once (see `lib/user/timezone.ts`), and the caller is a
 * browser, so the value is untrusted input like any other.
 */
export async function syncTimezone(timeZone: string): Promise<{ ok: boolean }> {
  const userId = await requireUserId();
  if (!isValidTimeZone(timeZone)) return { ok: false };

  const [current] = await db
    .select({ timezone: users.timezone })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (current?.timezone === timeZone) return { ok: true };

  await db.update(users).set({ timezone: timeZone }).where(eq(users.id, userId));

  // Every screen that shows a date or a day count was rendered against the old
  // zone, including the one the user is looking at right now.
  revalidatePath('/', 'layout');
  return { ok: true };
}
