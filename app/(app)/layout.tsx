import { redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { auth } from '@/auth';
import { db } from '@/lib/db/client';
import { financialAccounts } from '@/lib/db/schema';
import { getUserTimezone } from '@/lib/user/timezone';
import { BottomNav } from './_components/bottom-nav';
import { Fab } from './_components/fab';
import { SettingsButton } from './_components/settings-button';
import { TimezoneSync } from './_components/timezone-sync';

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect('/sign-in');

  const [hasAccount, timeZone] = await Promise.all([
    db
      .select({ id: financialAccounts.id })
      .from(financialAccounts)
      .where(
        and(
          eq(financialAccounts.userId, session.user.id),
          eq(financialAccounts.archived, false),
        ),
      )
      .limit(1),
    getUserTimezone(session.user.id),
  ]);
  if (hasAccount.length === 0) redirect('/onboarding/accounts');

  return (
    // pb-28 leaves headroom for the floating pill nav + safe-area inset.
    <div className="min-h-screen bg-background pb-28">
      <main
        className="mx-auto max-w-md px-5 pt-6"
        style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}
      >
        {children}
      </main>
      <SettingsButton />
      <Fab />
      <BottomNav />
      <TimezoneSync stored={timeZone} />
    </div>
  );
}
