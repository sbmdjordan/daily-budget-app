'use client';

import { Button } from '@/components/ui/button';
import { deleteTransaction } from '@/lib/transactions/actions';

export function DeleteTransactionForm({
  id,
  returnFilter,
  returnCategory,
}: {
  id: string;
  returnFilter?: string;
  returnCategory?: string;
}) {
  return (
    <form
      action={deleteTransaction}
      onSubmit={(e) => {
        if (!confirm('Delete this transaction? Balance will be restored.')) {
          e.preventDefault();
        }
      }}
    >
      <input type="hidden" name="id" value={id} />
      {returnFilter && <input type="hidden" name="returnFilter" value={returnFilter} />}
      {returnCategory && (
        <input type="hidden" name="returnCategory" value={returnCategory} />
      )}
      <Button type="submit" variant="destructive" className="w-full">
        Delete transaction
      </Button>
    </form>
  );
}
