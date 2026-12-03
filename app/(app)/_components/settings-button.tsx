'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Settings } from 'lucide-react';

/**
 * Top-right floating settings cog. Visible on every (app) tab.
 * Hides itself inside /settings/* so we don't double up with the back link.
 */
export function SettingsButton() {
  const pathname = usePathname();
  if (pathname.startsWith('/settings')) return null;

  return (
    <Link
      href="/settings"
      aria-label="Settings"
      className="fixed right-4 z-30 inline-flex size-9 items-center justify-center rounded-full border border-border bg-surface/80 text-muted-foreground shadow-[0_4px_12px_-4px_rgba(0,16,38,0.18)] backdrop-blur transition hover:text-foreground"
      style={{ top: 'max(0.875rem, env(safe-area-inset-top))' }}
    >
      <Settings className="size-4" strokeWidth={1.75} />
    </Link>
  );
}
