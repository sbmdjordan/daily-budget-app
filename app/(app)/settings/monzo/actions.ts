'use server';

import { revalidatePath } from 'next/cache';
import { and, eq, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { revalidateMoney } from '@/lib/revalidate';
import { parse, uuid, ymd } from '@/lib/validation';
import { db } from '@/lib/db/client';
import { bankConnections, financialAccounts } from '@/lib/db/schema';
import { syncAccount, type SyncResult } from '@/lib/monzo/sync';
import { deleteWebhook, getActiveConnection, registerWebhook } from '@/lib/monzo/client';
import { reconcileAccount, type ReconcileOutcome } from '@/lib/monzo/reconcile-account';

/** Clears every trace of a Monzo link from a financial account. */
const UNLINKED = {
  bankConnectionId: null,
  monzoAccountId: null,
  syncFromDate: null,
  lastSyncedAt: null,
  monzoWebhookId: null,
} as const;

const LinkInput = z.object({
  financialAccountId: uuid(),
  monzoAccountId: z.string().min(1),
  syncFromDate: ymd(),
});

export async function linkAccount(formData: FormData) {
  const userId = await requireUserId();
  const data = parse(LinkInput, {
    financialAccountId: formData.get('financialAccountId'),
    monzoAccountId: formData.get('monzoAccountId'),
    syncFromDate: formData.get('syncFromDate'),
  });

  const connection = await getActiveConnection(userId);
  if (!connection) throw new Error('Connect Monzo first.');

  const baseUrl = process.env.AUTH_URL ?? 'http://localhost:3000';
  const webhookId = await registerWebhook(
    connection,
    data.monzoAccountId,
    `${baseUrl}/api/webhooks/monzo`,
  );

  await db
    .update(financialAccounts)
    .set({
      bankConnectionId: connection.id,
      monzoAccountId: data.monzoAccountId,
      syncFromDate: data.syncFromDate,
      lastSyncedAt: null,
      monzoWebhookId: webhookId,
    })
    .where(
      and(eq(financialAccounts.id, data.financialAccountId), eq(financialAccounts.userId, userId)),
    );

  revalidatePath('/settings/monzo');
}

export async function unlinkAccount(financialAccountId: string) {
  const userId = await requireUserId();

  const [account] = await db
    .select({ monzoWebhookId: financialAccounts.monzoWebhookId })
    .from(financialAccounts)
    .where(and(eq(financialAccounts.id, financialAccountId), eq(financialAccounts.userId, userId)))
    .limit(1);

  if (account?.monzoWebhookId) {
    const connection = await getActiveConnection(userId);
    if (connection) await deleteWebhook(connection, account.monzoWebhookId);
  }

  await db
    .update(financialAccounts)
    .set(UNLINKED)
    .where(and(eq(financialAccounts.id, financialAccountId), eq(financialAccounts.userId, userId)));
  revalidatePath('/settings/monzo');
}

export async function syncNow(financialAccountId: string): Promise<SyncResult> {
  const userId = await requireUserId();
  const result = await syncAccount(userId, financialAccountId);
  revalidateMoney('/settings/monzo');
  return result;
}

export async function reconcileNow(financialAccountId: string): Promise<ReconcileOutcome> {
  const userId = await requireUserId();
  const outcome = await reconcileAccount(userId, financialAccountId);
  // The stored drift changed (reconcileAccount records it), so refresh anywhere
  // the drift banner can show.
  revalidateMoney('/settings/monzo');
  return outcome;
}

export async function disconnectMonzo() {
  const userId = await requireUserId();

  const connection = await getActiveConnection(userId);
  if (connection) {
    const linked = await db
      .select({ monzoWebhookId: financialAccounts.monzoWebhookId })
      .from(financialAccounts)
      .where(and(eq(financialAccounts.userId, userId), isNotNull(financialAccounts.monzoWebhookId)));
    for (const { monzoWebhookId } of linked) {
      if (monzoWebhookId) await deleteWebhook(connection, monzoWebhookId);
    }
  }

  await db.update(financialAccounts).set(UNLINKED).where(eq(financialAccounts.userId, userId));
  await db.delete(bankConnections).where(eq(bankConnections.userId, userId));
  revalidatePath('/settings/monzo');
}
