'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { parseJsonPayload } from '@/lib/validation';
import { db } from '@/lib/db/client';
import { financialAccounts, users, type PaydayBucketKey } from '@/lib/db/schema';

const Payload = z.object({
  debt: z.string().optional(),
  tax: z.string().optional(),
  invest: z.string().optional(),
  give: z.string().optional(),
  self_invest: z.string().optional(),
  set_aside: z.string().optional(),
  play: z.string().optional(),
});

export async function saveBucketAccounts(formData: FormData) {
  const userId = await requireUserId();

  const parsed = parseJsonPayload(Payload, formData.get('payload'));
  const entries = Object.entries(parsed) as [PaydayBucketKey, string | undefined][];

  await db.transaction(async (tx) => {
    const ids = entries.map(([, v]) => v).filter((v): v is string => !!v);
    if (ids.length > 0) {
      const owned = await tx
        .select({ id: financialAccounts.id })
        .from(financialAccounts)
        .where(and(eq(financialAccounts.userId, userId), inArray(financialAccounts.id, ids)));
      if (owned.length !== new Set(ids).size) {
        throw new Error('Account not found.');
      }
    }

    const [current] = await tx
      .select({ bucketAccounts: users.bucketAccounts })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    // Merge rather than replace, so a bucket hidden by the current
    // debt/tax toggles (and therefore absent from this submission) keeps
    // whatever default it already had.
    const mapping: Partial<Record<PaydayBucketKey, string>> = {
      ...(current?.bucketAccounts ?? {}),
    };
    for (const [key, value] of entries) {
      if (value) mapping[key] = value;
      else delete mapping[key];
    }

    await tx.update(users).set({ bucketAccounts: mapping }).where(eq(users.id, userId));
  });

  revalidatePath('/settings/bucket-accounts');
  revalidatePath('/budget/payday');
  redirect('/settings');
}
