'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { syncTimezone } from '@/lib/user/timezone-actions';

/**
 * Keeps the stored time zone in step with the device it is opened on.
 *
 * The server decides what "today" is — a server action writing a transaction
 * and the cron importing one both need the answer, and neither has a browser
 * to ask. So the browser tells it once, on load, and only when the two
 * disagree. Get on a plane, open the app, and the dates are right without
 * anyone changing a setting.
 *
 * Renders nothing. Cannot loop: after the write, `stored` comes back equal to
 * the device zone, and the ref stops a second attempt within a mount even if
 * the write failed.
 */
export function TimezoneSync({ stored }: { stored: string }) {
  const router = useRouter();
  const attempted = useRef(false);

  useEffect(() => {
    if (attempted.current) return;

    let device: string | undefined;
    try {
      device = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return; // A browser that can't name its zone keeps whatever is stored.
    }
    if (!device || device === stored) return;

    attempted.current = true;
    syncTimezone(device)
      .then((result) => {
        // Everything on screen was rendered against the old zone.
        if (result.ok) router.refresh();
      })
      .catch(() => {
        // Offline, or the session expired. The stored zone still works; the
        // next load tries again.
      });
  }, [stored, router]);

  return null;
}
