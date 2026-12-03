import Link from 'next/link';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { categories } from '@/lib/db/schema';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { BudgetGuide } from '@/app/_components/budget-guide';
import { StepIndicator } from '../_components/step-indicator';

export default async function OnboardingBudgetIntroPage() {
  const userId = await requireUserId();
  const cats = await db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.userId, userId))
    .limit(1);
  if (cats.length === 0) redirect('/onboarding/categories');

  return (
    <div className="space-y-7">
      <StepIndicator step={4} />
      <header className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Step 4 of 4 · Budget
        </p>
        <h1 className="text-[26px] font-semibold tracking-tight">Set your budget.</h1>
        <p className="text-[14px] leading-relaxed text-muted-foreground">
          A starting point, not a final answer. You&apos;ll refine it as you use
          the app — no pressure to get it perfect today.
        </p>
      </header>

      <BudgetGuide />

      <Link
        href="/onboarding/budget"
        className={cn(
          buttonVariants({ size: 'lg' }),
          'h-12 w-full rounded-xl',
        )}
      >
        I&apos;m ready →
      </Link>
    </div>
  );
}
