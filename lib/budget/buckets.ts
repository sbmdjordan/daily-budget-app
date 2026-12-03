import type { PaydayBucketKey } from '@/lib/db/schema';

export type BucketDef = {
  key: PaydayBucketKey;
  label: string;
  sub: string;
  /** User can manually change this bucket's amount (Play is the residual). */
  adjustable: boolean;
  /**
   * Only shown when this condition is on. `debt`/`tax` follow the user's
   * settings; `reimbursement` shows only when this payday actually carried one.
   */
  requires?: 'debt' | 'tax' | 'reimbursement' | 'set_aside';
};

/**
 * Display order + metadata for the payday split. Every bucket here is
 * transferable (gets a "Transferred" button); "Reserved expenses" is shown
 * separately and stays in the main account, so it isn't listed here.
 */
export const PAYDAY_BUCKETS: BucketDef[] = [
  // First, because it comes off the top: it was never part of the pay, so the
  // percentages below are calculated on what's left after it.
  {
    key: 'reimbursement',
    label: 'Reimbursement',
    sub: 'Owed back out — not yours to split',
    adjustable: false,
    requires: 'reimbursement',
  },
  // Same idea: pay above the baseline is kept out of the percentages and out of
  // Play, and waits here for a pot of its own.
  {
    key: 'set_aside',
    label: 'Set aside',
    sub: 'Pay above your old pay — not for spending yet',
    adjustable: false,
    requires: 'set_aside',
  },
  {
    key: 'debt',
    label: 'Credit card',
    sub: 'Pay this off first',
    adjustable: true,
    requires: 'debt',
  },
  { key: 'tax', label: 'Tax', sub: 'Set aside', adjustable: true, requires: 'tax' },
  { key: 'invest', label: 'Investing', sub: 'Into your investments', adjustable: true },
  { key: 'give', label: 'Giving', sub: 'Given away', adjustable: true },
  {
    key: 'self_invest',
    label: 'Investing in myself',
    sub: 'Courses, books, growth',
    adjustable: true,
  },
  { key: 'play', label: 'Play money', sub: 'Yours to spend', adjustable: false },
];

export const BUCKET_LABEL: Record<PaydayBucketKey, string> = Object.fromEntries(
  PAYDAY_BUCKETS.map((b) => [b.key, b.label]),
) as Record<PaydayBucketKey, string>;
