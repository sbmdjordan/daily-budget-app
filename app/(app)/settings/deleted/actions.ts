'use server';

import { requireUserId } from '@/lib/auth/session';
import { revalidateMoney } from '@/lib/revalidate';
import { restoreTransaction } from '@/lib/transactions/soft-delete';
import { parse, uuid } from '@/lib/validation';

export async function restoreDeletedTransaction(archiveId: string) {
  const userId = await requireUserId();
  parse(uuid('Invalid id.'), archiveId);

  await restoreTransaction(userId, archiveId);

  revalidateMoney('/settings/deleted');
}
