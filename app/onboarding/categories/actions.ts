'use server';

import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { parseJsonPayload } from '@/lib/validation';
import { db } from '@/lib/db/client';
import { categories, categoryGroups, users } from '@/lib/db/schema';
import { ensureCcCategory } from '@/lib/categories/credit-card';

const Payload = z.object({
  fixed: z.array(z.string().trim().min(1).max(60)).max(50),
  variable: z.array(z.string().trim().min(1).max(60)).max(50),
});

export async function saveCategoriesFromOnboarding(formData: FormData) {
  const userId = await requireUserId();

  const parsed = parseJsonPayload(Payload, formData.get('payload'));

  const fixed = uniqueOrdered(parsed.fixed);
  const variable = uniqueOrdered(parsed.variable);

  if (fixed.length === 0 && variable.length === 0) {
    throw new Error('Add at least one category to continue.');
  }

  await db.transaction(async (tx) => {
    let groupSort = 0;
    for (const [groupName, names] of [
      ['Fixed', fixed],
      ['Variable', variable],
    ] as const) {
      if (names.length === 0) continue;
      const [groupRow] = await tx
        .insert(categoryGroups)
        .values({ userId, name: groupName, sortOrder: groupSort++ })
        .returning({ id: categoryGroups.id });
      if (!groupRow) continue;
      await tx.insert(categories).values(
        names.map((name, idx) => ({
          userId,
          groupId: groupRow.id,
          name,
          sortOrder: idx,
        })),
      );
    }

    // If user marked CC debt in step 2, drop the auto-managed tag category in now.
    const [u] = await tx
      .select({ hasCcDebt: users.hasCcDebt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (u?.hasCcDebt) await ensureCcCategory(tx, userId);
  });

  redirect('/onboarding/budget-intro');
}

function uniqueOrdered(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}
