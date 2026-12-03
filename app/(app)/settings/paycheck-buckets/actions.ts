'use server';

import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { revalidateMoney } from '@/lib/revalidate';
import { parseJsonPayload } from '@/lib/validation';
import { db } from '@/lib/db/client';
import { users } from '@/lib/db/schema';
import { ensureCcCategory, removeCcCategory } from '@/lib/categories/credit-card';

const Payload = z.object({
  investPercent: z.number().int().min(0).max(100),
  givePercent: z.number().int().min(0).max(100),
  selfInvestPercent: z.number().int().min(0).max(100),
  hasCcDebt: z.boolean(),
  debtPercent: z.number().int().min(0).max(100),
  selfEmployed: z.boolean(),
  taxPercent: z.number().int().min(0).max(100),
  // Pay before a rise, in pence. Null switches the set-aside off.
  baselinePayMinor: z.number().int().min(1).max(100_000_000).nullable(),
});

export async function savePaycheckBuckets(formData: FormData) {
  const userId = await requireUserId();

  const parsed = parseJsonPayload(Payload, formData.get('payload'));

  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ hasCcDebt: users.hasCcDebt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    await tx
      .update(users)
      .set({
        investPercent: parsed.investPercent,
        givePercent: parsed.givePercent,
        selfInvestPercent: parsed.selfInvestPercent,
        hasCcDebt: parsed.hasCcDebt,
        debtPercent: parsed.debtPercent,
        selfEmployed: parsed.selfEmployed,
        taxPercent: parsed.taxPercent,
        baselinePayMinor: parsed.baselinePayMinor,
      })
      .where(eq(users.id, userId));

    if (parsed.hasCcDebt && !current?.hasCcDebt) {
      await ensureCcCategory(tx, userId);
    } else if (!parsed.hasCcDebt && current?.hasCcDebt) {
      await removeCcCategory(tx, userId);
    }
  });

  revalidateMoney('/settings/paycheck-buckets');
  redirect('/settings');
}
