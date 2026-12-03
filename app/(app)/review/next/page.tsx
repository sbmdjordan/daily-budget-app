import { redirect } from 'next/navigation';
import { requireUserId } from '@/lib/auth/session';
import { nextToReview } from '@/lib/push/review';

/** Where the "N new payments to sort" pop-up lands. */
export default async function NextReviewPage() {
  const userId = await requireUserId();
  const next = await nextToReview(userId);
  redirect(next ? `/review/${next}` : '/budget');
}
