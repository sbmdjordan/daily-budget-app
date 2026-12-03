'use client';

import { SubmitButton } from '@/components/ui/submit-button';
import { restoreDeletedTransaction } from './actions';

export function RestoreForm({ archiveId }: { archiveId: string }) {
  return (
    <form action={restoreDeletedTransaction.bind(null, archiveId)}>
      <SubmitButton variant="outline" className="h-9 rounded-lg" pendingText="Putting back…">
        Put it back
      </SubmitButton>
    </form>
  );
}
