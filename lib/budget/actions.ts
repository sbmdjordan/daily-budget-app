'use server';

import { revalidatePath } from 'next/cache';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { categories } from '@/lib/db/schema';
import { parse, uuid } from '@/lib/validation';

const PinInput = z.object({
  categoryId: uuid(),
  pinned: z.boolean(),
});

/**
 * Pin / unpin a category on the Budget home. Pinned categories show by
 * default; unpinned ones tuck behind the "Show all" toggle. User-scoped —
 * the where(userId) guard is what keeps one user from flipping another's
 * categories. Never touches hideFromBudget categories (auto-managed).
 */
export async function setCategoryPinned(categoryId: string, pinned: boolean) {
  const userId = await requireUserId();

  const parsed = parse(PinInput, { categoryId, pinned });

  await db
    .update(categories)
    .set({ pinned: parsed.pinned })
    .where(
      and(
        eq(categories.id, parsed.categoryId),
        eq(categories.userId, userId),
        eq(categories.hideFromBudget, false),
      ),
    );

  revalidatePath('/budget');
}
