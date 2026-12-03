import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { and, asc, eq } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { financialAccounts } from '@/lib/db/schema';
import { getActiveConnection, listMonzoAccounts } from '@/lib/monzo/client';
import { getUserTimezone } from '@/lib/user/timezone';
import { todayYmd } from '@/lib/date';
import { MonzoLinkForm } from './_link-form';
import { DisconnectButton } from './_disconnect-button';

export default async function MonzoSettingsPage() {
  const userId = await requireUserId();

  const connection = await getActiveConnection(userId);

  const accounts = await db
    .select({
      id: financialAccounts.id,
      name: financialAccounts.name,
      monzoAccountId: financialAccounts.monzoAccountId,
      syncFromDate: financialAccounts.syncFromDate,
      lastSyncedAt: financialAccounts.lastSyncedAt,
    })
    .from(financialAccounts)
    .where(and(eq(financialAccounts.userId, userId), eq(financialAccounts.archived, false)))
    .orderBy(asc(financialAccounts.sortOrder), asc(financialAccounts.name));

  const monzoAccounts =
    connection && connection.status === 'active' ? await listMonzoAccounts(connection) : [];

  const timeZone = await getUserTimezone(userId);

  return (
    <div className="space-y-6">
      <Link
        href="/settings"
        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground transition hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" strokeWidth={2} /> Settings
      </Link>

      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Bank sync
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Monzo</h1>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
          Link an account below, pick the date sync should start from, then
          use &quot;Sync now&quot; whenever you want new transactions pulled
          in. Nothing before that date is ever touched.
        </p>
      </header>

      {!connection ? (
        <a
          href="/api/monzo/authorize"
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-surface/40 px-4 py-3 text-[13.5px] font-semibold text-foreground transition hover:border-primary/60 hover:bg-surface hover:text-primary"
        >
          Connect Monzo
        </a>
      ) : connection.status === 'needs_reauth' || monzoAccounts === null ? (
        // A null account list is how Monzo's 90-day lapse is discovered.
        <div className="space-y-3 rounded-2xl border border-dashed border-destructive/40 bg-destructive/5 p-4">
          <p className="text-[13px] leading-relaxed text-foreground">
            Monzo access needs reconnecting. Monzo asks for this every 90
            days. Tap below, then approve it in the Monzo app.
          </p>
          <a
            href="/api/monzo/authorize"
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-border bg-surface px-4 py-2.5 text-[13.5px] font-semibold transition hover:bg-muted"
          >
            Reconnect Monzo
          </a>
        </div>
      ) : (
        <>
          <MonzoLinkForm
            accounts={accounts}
            monzoAccounts={monzoAccounts}
            today={todayYmd(timeZone)}
          />
          <DisconnectButton />
        </>
      )}
    </div>
  );
}
