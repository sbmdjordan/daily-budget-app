'use server';

import { redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { categories } from '@/lib/db/schema';

export async function setDefaultBudgets(formData: FormData) {
  const userId = await requireUserId();

  const updates: { id: string; amountMinor: number }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith('amount-')) continue;
    const id = key.slice('amount-'.length);
    const str = String(value).trim();
    if (!str) continue;
    const parsed = parseFloat(str);
    if (Number.isNaN(parsed) || parsed < 0) continue;
    updates.push({ id, amountMinor: Math.round(parsed * 100) });
  }

  if (updates.length > 0) {
    await db.transaction(async (tx) => {
      for (const u of updates) {
        await tx
          .update(categories)
          .set({ defaultAmountMinor: u.amountMinor })
          .where(and(eq(categories.id, u.id), eq(categories.userId, userId)));
      }
    });
  }

  redirect('/budget');
}
