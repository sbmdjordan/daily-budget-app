import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireUserId } from '@/lib/auth/session';
import { PushToggle } from './_toggle';

export default async function NotificationsPage() {
  await requireUserId();
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;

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
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Payment pop-ups</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
          When a card payment comes in that the app can&apos;t sort on its own, you get a pop-up
          with your two most likely categories. Tap one and it&apos;s done. Tap the pop-up itself
          for every category.
        </p>
      </header>

      <div className="rounded-2xl border border-border bg-surface p-4">
        <PushToggle publicKey={publicKey} />
      </div>
    </div>
  );
}
