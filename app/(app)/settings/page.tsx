import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { signOut } from '@/auth';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { users } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { Button } from '@/components/ui/button';
import { resolveTimeZone } from '@/lib/user/timezone';
import { todayYmd } from '@/lib/date';
import { ResetDataForm } from './_reset-form';
import { DeleteAccountForm } from './_delete-form';

export default async function SettingsPage() {
  const userId = await requireUserId();
  const [user] = await db
    .select({ email: users.email, timezone: users.timezone })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const timeZone = resolveTimeZone(user?.timezone);
  const todayHere = new Date(`${todayYmd(timeZone)}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  return (
    <div className="space-y-7">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Account
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Settings</h1>
        {user ? (
          <p className="mt-1.5 text-[13px] text-muted-foreground">
            Signed in as <span className="font-mono">{user.email}</span>
          </p>
        ) : null}
      </header>

      <section className="space-y-2.5">
        <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Budget
        </h2>
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
          <SettingsRow href="/settings/categories" label="Categories" />
          <SettingsRow href="/settings/paycheck-buckets" label="Paycheck buckets" />
          <SettingsRow href="/settings/bucket-accounts" label="Default pot accounts" />
          <SettingsRow href="/settings/budget-guide" label="How to set your budget" />
          <SettingsRow href="/settings/deleted" label="Deleted transactions" />
        </ul>
      </section>

      <section className="space-y-2.5">
        <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Dates
        </h2>
        <div className="space-y-1 rounded-2xl border border-border bg-surface p-4">
          <p className="text-[14px] font-semibold">Today is {todayHere}</p>
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            Time zone <span className="font-mono">{timeZone}</span>, taken from
            this device. Every transaction date follows it, and it updates on
            its own if you move.
          </p>
        </div>
      </section>

      <section className="space-y-2.5">
        <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Bank sync
        </h2>
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
          <SettingsRow href="/settings/monzo" label="Connect Monzo" />
          <SettingsRow href="/settings/notifications" label="Payment pop-ups" />
        </ul>
      </section>

      <section className="space-y-2.5">
        <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Session
        </h2>
        <div className="space-y-3 rounded-2xl border border-border bg-surface p-4">
          <p className="text-[14px] font-semibold">Sign out</p>
          <form
            action={async () => {
              'use server';
              await signOut({ redirectTo: '/sign-in' });
            }}
          >
            <Button type="submit" variant="outline" size="sm" className="rounded-lg">
              Sign out
            </Button>
          </form>
        </div>
      </section>

      <section className="space-y-2.5">
        <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-destructive">
          Danger zone
        </h2>

        <div className="space-y-3 rounded-2xl border border-border bg-surface p-4">
          <div>
            <p className="text-[14px] font-semibold">Reset my data</p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
              Wipes accounts, categories, transactions, and budgets. You stay
              signed in. Useful if your setup is wrong and you want to start
              clean.
            </p>
          </div>
          <ResetDataForm />
        </div>

        <div className="space-y-3 rounded-2xl border border-destructive/30 bg-surface p-4">
          <div>
            <p className="text-[14px] font-semibold">Delete my account</p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
              Permanently removes your account and every transaction, account
              and category. Can&apos;t be undone.
            </p>
          </div>
          <DeleteAccountForm />
        </div>
      </section>
    </div>
  );
}

function SettingsRow({ href, label }: { href: string; label: string }) {
  return (
    <li>
      <Link
        href={href}
        className="flex items-center justify-between px-4 py-3.5 transition hover:bg-muted/40"
      >
        <span className="text-[14px] font-semibold">{label}</span>
        <ChevronRight className="size-4 text-muted-foreground" strokeWidth={1.75} />
      </Link>
    </li>
  );
}
