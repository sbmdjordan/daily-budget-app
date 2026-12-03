import { NextRequest, NextResponse } from 'next/server';
import { and, isNotNull } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { financialAccounts } from '@/lib/db/schema';
import { syncAccount } from '@/lib/monzo/sync';

/**
 * Scheduled sync for every account linked to Monzo, across all users.
 * Vercel Cron calls this with an Authorization header matching CRON_SECRET —
 * without a matching secret this refuses to run, so it can't be triggered by
 * a random request to the URL.
 */
export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get('authorization');
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const linked = await db
    .select({ id: financialAccounts.id, userId: financialAccounts.userId })
    .from(financialAccounts)
    .where(
      and(isNotNull(financialAccounts.bankConnectionId), isNotNull(financialAccounts.monzoAccountId)),
    );

  const results = [];
  for (const account of linked) {
    try {
      const result = await syncAccount(account.userId, account.id);
      results.push({ accountId: account.id, ...result });
    } catch (e) {
      results.push({
        accountId: account.id,
        imported: 0,
        unchanged: 0,
        skipped: 0,
        corrected: 0,
        needsAttention: [],
        error: e instanceof Error ? e.message : 'Unknown error',
      });
    }
  }

  return NextResponse.json({ synced: results.length, results });
}
