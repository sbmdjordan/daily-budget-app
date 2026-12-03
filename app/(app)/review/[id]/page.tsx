import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { transactions } from '@/lib/db/schema';
import { formatGbp, formatShortDate } from '@/lib/format';
import { getUserTimezone } from '@/lib/user/timezone';
import {
  MAX_GUESSES,
  popularCategoryIds,
  rankGuesses,
  spendCategoryOptions,
  type CategoryOption,
} from '@/lib/push/guess';
import { cn } from '@/lib/utils';
import { fileAndNext } from '../actions';

/**
 * The screen a review pop-up opens: every category as a one-tap button, best
 * guesses first. `?g=` carries the guesses the pop-up was sent with, so the AI
 * isn't asked twice; without it, the user's most-used categories lead.
 */
export default async function ReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ g?: string }>;
}) {
  const { id } = await params;
  const { g } = await searchParams;
  const userId = await requireUserId();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return notFound();

  const [row] = await db
    .select({
      id: transactions.id,
      type: transactions.type,
      amountMinor: transactions.amountMinor,
      date: transactions.date,
      payee: transactions.payee,
      payeeHint: transactions.payeeHint,
      categoryId: transactions.categoryId,
      needsReview: transactions.needsReview,
    })
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
    .limit(1);
  if (!row) return notFound();
  if (row.type !== 'spend') redirect(`/transactions/${row.id}`);

  const timeZone = await getUserTimezone(userId);
  const [options, popular] = await Promise.all([
    spendCategoryOptions(userId),
    popularCategoryIds(userId, timeZone),
  ]);
  const byId = new Map(options.map((o) => [o.id, o]));
  const guesses = rankGuesses({
    history: [],
    ai: (g ?? '').split(',').filter(Boolean),
    popular,
    valid: new Set(byId.keys()),
    limit: MAX_GUESSES,
  })
    .map((cid) => byId.get(cid))
    .filter((c): c is CategoryOption => Boolean(c));

  const groups = new Map<string, CategoryOption[]>();
  for (const o of options) groups.set(o.groupName, [...(groups.get(o.groupName) ?? []), o]);
  const current = row.categoryId ? byId.get(row.categoryId)?.name : null;

  return (
    <div className="space-y-6">
      <header className="rounded-3xl bg-ink p-5 text-[color:var(--ink-foreground)] shadow-[0_18px_40px_-24px_rgba(0,16,38,0.45)]">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[color:var(--ink-foreground)]/55">
          {formatShortDate(row.date)}
        </p>
        <p className="mt-1 font-mono text-[34px] font-semibold leading-none tracking-tight tabular-nums">
          {formatGbp(row.amountMinor, true)}
        </p>
        <p className="mt-3 text-[15px] font-semibold">{row.payee ?? 'Unknown payee'}</p>
        {row.payeeHint ? (
          <p className="mt-0.5 text-[13px] text-[color:var(--ink-foreground)]/70">{row.payeeHint}</p>
        ) : null}
        {!row.needsReview && current ? (
          <p className="mt-2 text-[12px] text-[color:var(--ink-foreground)]/60">
            Currently filed under {current}
          </p>
        ) : null}
      </header>

      {guesses.length > 0 ? (
        <section className="space-y-2.5">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Most likely
          </h2>
          <div className="grid grid-cols-1 gap-2">
            {guesses.map((c) => (
              <CategoryButton key={c.id} id={row.id} category={c} big />
            ))}
          </div>
        </section>
      ) : null}

      {[...groups.entries()].map(([group, cats]) => (
        <section key={group} className="space-y-2.5">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {group}
          </h2>
          <div className="grid grid-cols-2 gap-2">
            {cats.map((c) => (
              <CategoryButton key={c.id} id={row.id} category={c} />
            ))}
          </div>
        </section>
      ))}

      <div className="flex items-center justify-between border-t border-border pt-4 text-[13px]">
        <Link href={`/transactions/${row.id}`} className="font-medium text-muted-foreground hover:text-foreground">
          Edit full details
        </Link>
        <Link href="/budget" className="font-medium text-muted-foreground hover:text-foreground">
          Done for now
        </Link>
      </div>
    </div>
  );
}

function CategoryButton({
  id,
  category,
  big = false,
}: {
  id: string;
  category: CategoryOption;
  big?: boolean;
}) {
  return (
    <form action={fileAndNext}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="categoryId" value={category.id} />
      <button
        type="submit"
        className={cn(
          'w-full rounded-2xl border border-border bg-surface px-4 text-left font-semibold transition active:scale-[0.99] hover:bg-muted/40',
          big ? 'py-4 text-[15px]' : 'py-3 text-[13.5px]',
        )}
      >
        {category.name}
      </button>
    </form>
  );
}
