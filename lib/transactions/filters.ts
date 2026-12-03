/**
 * The Transactions list's filter pills, and the one place that builds a link
 * back to a filtered view.
 *
 * Shared between the page and the server actions so that editing a transaction
 * can return you to the filter you came from. Working through the "Needs
 * review" queue is the case that matters: being dropped back on "All" after
 * every save means re-selecting the filter for each of five transactions.
 */
export const TRANSACTION_FILTERS = [
  { key: 'all', label: 'All', types: undefined, needsReview: false },
  { key: 'spend', label: 'Spend', types: ['spend'] as const, needsReview: false },
  { key: 'income', label: 'Income', types: ['income'] as const, needsReview: false },
  {
    key: 'transfer',
    label: 'Transfer',
    types: ['transfer', 'adjustment'] as const,
    needsReview: false,
  },
  { key: 'review', label: 'Needs review', types: undefined, needsReview: true },
] as const;

export type TransactionFilterKey = (typeof TRANSACTION_FILTERS)[number]['key'];

const KEYS: readonly string[] = TRANSACTION_FILTERS.map((f) => f.key);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Build a `/transactions` URL for a filter + optional category.
 *
 * Takes unknown input and validates rather than interpolating, because server
 * actions feed it values straight off a form. It can only ever produce a
 * `/transactions` path, so a tampered field can't turn a post-save redirect
 * into an open redirect.
 */
export function transactionsHref(filter?: unknown, categoryId?: unknown): string {
  const params = new URLSearchParams();
  if (typeof filter === 'string' && KEYS.includes(filter) && filter !== 'all') {
    params.set('filter', filter);
  }
  if (typeof categoryId === 'string' && UUID.test(categoryId)) {
    params.set('category', categoryId);
  }
  const qs = params.toString();
  return qs ? `/transactions?${qs}` : '/transactions';
}
