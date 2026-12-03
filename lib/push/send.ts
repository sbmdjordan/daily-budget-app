import { sendNotification, WebPushError } from 'web-push';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { pushSubscriptions, transactions } from '@/lib/db/schema';
import { formatGbp } from '@/lib/format';
import type { MonzoTransaction } from '@/lib/monzo/client';
import { createReviewToken } from './token';
import { guessCategories, spendCategoryOptions } from './guess';

/**
 * The review pop-up: one notification per newly-synced spend that sync could
 * not categorise on its own, with the two likeliest categories as buttons.
 * Tapping the notification itself opens the full one-tap list in the app.
 *
 * Android shows at most two action buttons on a web notification, so two is
 * the ceiling regardless of how many guesses exist.
 *
 * Everything here is best-effort and swallowed: a pop-up that fails to send
 * must never fail the sync that triggered it. The transaction still sits in
 * "Needs review" either way.
 */

const BUTTONS = 2;
/** More than this many in one sync (a catch-up after a reconnect) → one summary instead. */
const MAX_INDIVIDUAL = 3;

export type ReviewCandidate = { transactionId: string; monzo: MonzoTransaction };

export type PushPayload =
  | {
      kind: 'review';
      title: string;
      body: string;
      tag: string;
      token: string;
      actions: { id: string; title: string }[];
      url: string;
    }
  | { kind: 'summary' | 'test'; title: string; body: string; tag: string; url: string };

function vapid() {
  // Trimmed: a value pasted or piped into Vercel can carry a stray newline,
  // which web-push rejects as a malformed key.
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = (process.env.VAPID_SUBJECT || process.env.AUTH_URL)?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  return { publicKey, privateKey, subject };
}

export function pushConfigured(): boolean {
  return vapid() !== null;
}

/** "₩6,000" from Monzo's local minor units, using the currency's own decimals. */
export function formatLocal(minor: number, currency: string): string {
  const fmt = new Intl.NumberFormat('en-GB', { style: 'currency', currency });
  const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
  return fmt.format(Math.abs(minor) / 10 ** digits);
}

function timeLabel(iso: string, timeZone: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('en-GB', {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  });
}

/** Send one payload to every device the user has turned pop-ups on for. */
export async function pushToUser(userId: string, payload: PushPayload): Promise<number> {
  const keys = vapid();
  if (!keys) return 0;
  const subs = await db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));

  let sent = 0;
  const gone: string[] = [];
  await Promise.all(
    subs.map(async (s) => {
      try {
        await sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { vapidDetails: keys, TTL: 24 * 60 * 60, urgency: 'high' },
        );
        sent++;
      } catch (e) {
        // 404/410: the browser unsubscribed or the app was uninstalled.
        if (e instanceof WebPushError && (e.statusCode === 404 || e.statusCode === 410)) {
          gone.push(s.id);
        } else {
          console.error('Push send failed:', e);
        }
      }
    }),
  );
  if (gone.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
  return sent;
}

/**
 * Called by sync after a batch. Works out guesses (and the plain-English hint,
 * saved on the row so the app shows it too), then sends the pop-ups.
 */
export async function notifyNewReviews(
  userId: string,
  timeZone: string,
  candidates: ReviewCandidate[],
): Promise<void> {
  if (candidates.length === 0) return;
  try {
    if (candidates.length > MAX_INDIVIDUAL) {
      await pushToUser(userId, {
        kind: 'summary',
        title: `${candidates.length} new payments to sort`,
        body: 'Tap to go through them one tap each.',
        tag: 'review-summary',
        url: '/review/next',
      });
      return;
    }

    const names = new Map((await spendCategoryOptions(userId)).map((c) => [c.id, c.name]));

    for (const { transactionId, monzo } of candidates) {
      const [row] = await db
        .select({
          amountMinor: transactions.amountMinor,
          payee: transactions.payee,
          needsReview: transactions.needsReview,
        })
        .from(transactions)
        .where(and(eq(transactions.id, transactionId), eq(transactions.userId, userId)))
        .limit(1);
      if (!row?.needsReview) continue;

      const foreign =
        monzo.local_currency && monzo.local_currency !== 'GBP' && monzo.local_amount != null
          ? { minor: monzo.local_amount, currency: monzo.local_currency }
          : null;
      const when = timeLabel(monzo.created, timeZone);

      const guess = await guessCategories(userId, timeZone, {
        payee: row.payee,
        description: monzo.description || null,
        monzoCategory: monzo.category ?? null,
        localAmountMinor: foreign?.minor ?? null,
        localCurrency: foreign?.currency ?? null,
        amountMinor: row.amountMinor,
        localTimeLabel: when,
      });

      if (guess.hint) {
        await db
          .update(transactions)
          .set({ payeeHint: guess.hint })
          .where(eq(transactions.id, transactionId));
      }

      const gbp = formatGbp(row.amountMinor, true);
      const amount = foreign ? `${formatLocal(foreign.minor, foreign.currency)} (${gbp})` : gbp;
      const where = row.payee ?? 'Unknown payee';

      await pushToUser(userId, {
        kind: 'review',
        title: `${amount} · ${where}`,
        body: [guess.hint, when].filter(Boolean).join(' · ') || 'What was this for?',
        tag: `review-${transactionId}`,
        token: createReviewToken(userId, transactionId),
        actions: guess.categoryIds
          .slice(0, BUTTONS)
          .map((id) => ({ id, title: names.get(id) ?? 'Category' })),
        url: `/review/${transactionId}?g=${guess.categoryIds.join(',')}`,
      });
    }
  } catch (e) {
    console.error('Review notifications failed:', e);
  }
}
