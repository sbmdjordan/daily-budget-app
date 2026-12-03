import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { and, asc, eq } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { financialAccounts, users } from '@/lib/db/schema';
import { PAYDAY_BUCKETS } from '@/lib/budget/buckets';
import { BucketAccountsForm } from './_form';

export default async function BucketAccountsSettingsPage() {
  const userId = await requireUserId();

  const [userRows, accounts] = await Promise.all([
    db
      .select({
        hasCcDebt: users.hasCcDebt,
        selfEmployed: users.selfEmployed,
        bucketAccounts: users.bucketAccounts,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1),
    db
      .select({ id: financialAccounts.id, name: financialAccounts.name })
      .from(financialAccounts)
      .where(and(eq(financialAccounts.userId, userId), eq(financialAccounts.archived, false)))
      .orderBy(asc(financialAccounts.sortOrder), asc(financialAccounts.name)),
  ]);
  const [user] = userRows;
  if (!user) redirect('/sign-in');

  const buckets = PAYDAY_BUCKETS.filter((b) =>
    b.requires === 'debt' ? user.hasCcDebt : b.requires === 'tax' ? user.selfEmployed : true,
  );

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
          Budget
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Default pot accounts</h1>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
          Set where each bucket goes by default. On payday, tapping &quot;Mark
          transferred&quot; will move straight there instead of asking each time.
        </p>
      </header>

      <BucketAccountsForm
        buckets={buckets}
        accounts={accounts}
        initial={user.bucketAccounts ?? {}}
      />
    </div>
  );
}
