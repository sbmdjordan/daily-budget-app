'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PieChart, ArrowDownUp, WalletCards } from 'lucide-react';
import { cn } from '@/lib/utils';

const tabs = [
  { href: '/budget', label: 'Budget', icon: PieChart },
  { href: '/transactions', label: 'Transactions', icon: ArrowDownUp },
  { href: '/accounts', label: 'Accounts', icon: WalletCards },
] as const;

/**
 * Floating pill nav: ink-coloured background, cream chip behind the active tab.
 * Sits above the safe-area inset on iOS, never butts the home indicator.
 */
export function BottomNav() {
  const pathname = usePathname();

  return (
    <nav
      className="fixed inset-x-0 z-20 flex justify-center px-4"
      style={{ bottom: 'max(0.875rem, env(safe-area-inset-bottom))' }}
      aria-label="Primary"
    >
      <div className="flex w-full max-w-[360px] gap-1 rounded-full bg-ink p-1 shadow-[0_12px_30px_-12px_rgba(0,16,38,0.45)] ring-1 ring-black/10">
        {tabs.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex flex-1 items-center justify-center gap-2 rounded-full px-3 py-2.5 text-[11px] font-medium transition-colors',
                active
                  ? 'bg-background text-foreground'
                  : 'text-[color:var(--ink-foreground)]/60 hover:text-[color:var(--ink-foreground)]',
              )}
            >
              <Icon className="size-4" strokeWidth={active ? 2.25 : 1.75} />
              <span>{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
