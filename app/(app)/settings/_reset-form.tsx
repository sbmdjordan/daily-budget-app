'use client';

import { Button } from '@/components/ui/button';
import { resetMyData } from '@/lib/user/actions';

export function ResetDataForm() {
  return (
    <form
      action={resetMyData}
      onSubmit={(e) => {
        if (
          !confirm(
            'Reset everything? This wipes your accounts, categories, transactions and budgets. You stay signed in but start onboarding from scratch.',
          )
        ) {
          e.preventDefault();
        }
      }}
    >
      <Button type="submit" variant="outline" className="w-full">
        Reset my data
      </Button>
    </form>
  );
}
