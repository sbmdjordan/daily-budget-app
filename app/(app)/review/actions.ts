'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { fileSpend, nextToReview } from '@/lib/push/review';
import { revalidateMoney } from '@/lib/revalidate';

const Input = z.object({ id: z.uuid(), categoryId: z.uuid() });

/** One tap on the review screen: file it, then straight on to the next one. */
export async function fileAndNext(formData: FormData) {
  const userId = await requireUserId();
  const { id, categoryId } = Input.parse({
    id: formData.get('id'),
    categoryId: formData.get('categoryId'),
  });
  const ok = await fileSpend(userId, id, categoryId);
  if (!ok) throw new Error("That couldn't be saved. Open it from Transactions instead.");
  revalidateMoney();
  const next = await nextToReview(userId);
  redirect(next ? `/review/${next}` : '/budget');
}
