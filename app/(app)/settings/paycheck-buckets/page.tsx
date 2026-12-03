import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { eq } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { users } from '@/lib/db/schema';
import { PaycheckBucketsForm } from './_form';

export default async function PaycheckBucketsSettingsPage() {
  const userId = await requireUserId();
  const [user] = await db
    .select({
      investPercent: users.investPercent,
      givePercent: users.givePercent,
      selfInvestPercent: users.selfInvestPercent,
      hasCcDebt: users.hasCcDebt,
      debtPercent: users.debtPercent,
      selfEmployed: users.selfEmployed,
      taxPercent: users.taxPercent,
      baselinePayMinor: users.baselinePayMinor,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) redirect('/sign-in');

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
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">
          Paycheck buckets
        </h1>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
          The percentages applied to each paycheck when you tap &quot;I&apos;ve
          been paid&quot;. Edit any time.
        </p>
      </header>

      <PaycheckBucketsForm initial={user} />
    </div>
  );
}
