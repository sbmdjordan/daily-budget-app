'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Plus } from 'lucide-react';

/**
 * Forest-green FAB. Anchored above the bottom nav, hidden on the
 * "log a transaction" screen itself.
 */
export function Fab() {
  const pathname = usePathname();
  if (pathname.startsWith('/transactions/new')) return null;

  return (
    <Link
      href="/transactions/new"
      aria-label="Add transaction"
      className="fixed right-5 z-30 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_14px_28px_-10px_rgba(17,58,30,0.55)] transition hover:scale-105 active:scale-95"
      style={{ bottom: 'calc(env(safe-area-inset-bottom) + 5.25rem)' }}
    >
      <Plus className="size-6" strokeWidth={2.25} />
    </Link>
  );
}
