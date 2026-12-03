import { NextRequest, NextResponse } from 'next/server';
import { and, eq, isNotNull } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { financialAccounts } from '@/lib/db/schema';
import { syncAccount } from '@/lib/monzo/sync';

/**
 * Monzo pushes an event here the instant a transaction posts. Monzo has no
 * webhook signature scheme, so the payload's own transaction data is never
 * trusted or written directly — it's only used to look up which local
 * account to re-sync, then syncAccount() does the real, authenticated fetch
 * from Monzo's API (the same trusted path the cron and "Sync now" use). A
 * forged POST here can at worst trigger an extra authenticated re-sync.
 *
 * Always returns 200, even on internal errors, so Monzo never disables the
 * webhook after a transient bug on our side — the daily cron is the backstop
 * if a delivery is ever missed.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const monzoAccountId = body?.data?.account_id;
    if (typeof monzoAccountId !== 'string') {
      return NextResponse.json({ ok: true });
    }

    const [account] = await db
      .select({ id: financialAccounts.id, userId: financialAccounts.userId })
      .from(financialAccounts)
      .where(
        and(
          eq(financialAccounts.monzoAccountId, monzoAccountId),
          isNotNull(financialAccounts.bankConnectionId),
        ),
      )
      .limit(1);

    if (account) {
      await syncAccount(account.userId, account.id);
    }
  } catch (e) {
    console.error('Monzo webhook handling failed:', e);
  }

  return NextResponse.json({ ok: true });
}
