'use server';

import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { pushSubscriptions } from '@/lib/db/schema';
import { pushToUser } from '@/lib/push/send';

const Sub = z.object({
  endpoint: z.url().max(2000),
  keys: z.object({ p256dh: z.string().max(500), auth: z.string().max(500) }),
});

export async function savePushSubscription(raw: unknown): Promise<{ ok: boolean }> {
  const userId = await requireUserId();
  const parsed = Sub.safeParse(raw);
  if (!parsed.success) return { ok: false };
  const { endpoint, keys } = parsed.data;
  await db
    .insert(pushSubscriptions)
    .values({ userId, endpoint, p256dh: keys.p256dh, auth: keys.auth })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId, p256dh: keys.p256dh, auth: keys.auth },
    });
  return { ok: true };
}

export async function removePushSubscription(endpoint: string): Promise<void> {
  const userId = await requireUserId();
  await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
}

export async function sendTestPush(): Promise<{ sent: number }> {
  const userId = await requireUserId();
  const sent = await pushToUser(userId, {
    kind: 'test',
    title: 'Pop-ups are on',
    body: 'Each new card payment will appear like this, with your two best guesses as buttons.',
    tag: 'review-test',
    url: '/budget',
  });
  return { sent };
}
