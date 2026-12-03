import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { BudgetGuide } from '@/app/_components/budget-guide';

export default function BudgetGuideReviewPage() {
  return (
    <div className="space-y-8 pb-8">
      <Link
        href="/settings"
        className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="mr-1 size-4" /> Settings
      </Link>

      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">How to set your budget</h1>
        <p className="text-sm text-muted-foreground">
          Refresher on how to work out the monthly amount for each category.
          You can edit the numbers any time from the Categories page.
        </p>
      </header>

      <BudgetGuide />

      <Link
        href="/settings/categories"
        className="inline-flex items-center text-sm font-medium hover:underline"
      >
        Edit categories →
      </Link>
    </div>
  );
}
