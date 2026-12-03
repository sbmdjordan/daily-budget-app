'use server';

import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { users } from '@/lib/db/schema';

const Payload = z.object({
  hasCcDebt: z.boolean(),
  debtPercent: z.number().int().min(0).max(100),
  selfEmployed: z.boolean(),
  taxPercent: z.number().int().min(0).max(100),
});

export async function savePaycheckSetup(formData: FormData) {
  const userId = await requireUserId();

  const raw = formData.get('payload');
  if (typeof raw !== 'string') throw new Error('Missing payload');
  let parsed;
  try {
    parsed = Payload.parse(JSON.parse(raw));
  } catch {
    throw new Error('Invalid input');
  }

  await db
    .update(users)
    .set({
      hasCcDebt: parsed.hasCcDebt,
      debtPercent: parsed.debtPercent,
      selfEmployed: parsed.selfEmployed,
      taxPercent: parsed.taxPercent,
    })
    .where(eq(users.id, userId));

  redirect('/onboarding/categories');
}
