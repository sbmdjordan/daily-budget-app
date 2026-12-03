import { desc, eq } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { bankConnections, type BankConnection } from '@/lib/db/schema';

const MONZO_API = 'https://api.monzo.com';

/** Raw shape of a Monzo transaction, trimmed to the fields sync actually uses. */
export type MonzoTransaction = {
  id: string;
  amount: number; // minor units; negative = spend, positive = income (Monzo's convention)
  created: string; // ISO datetime
  description: string;
  merchant?: { name: string } | null;
  /** Monzo's own spending category, e.g. 'eating_out', 'groceries'. Hint only. */
  category?: string;
  /** What was charged in the shop's own currency (e.g. KRW), minor units, signed. */
  local_amount?: number;
  local_currency?: string;
  decline_reason?: string | null;
  scheme?: string;
  /** Pot moves carry the pot here (`pot_id`). Undocumented; also see `description`. */
  metadata?: Record<string, string> | null;
};

type RefreshResult =
  | { ok: true; connection: BankConnection }
  | { ok: false; deadGrant: boolean; error: string };

/**
 * Monzo's ~90-day Strong Customer Authentication limit, as it actually
 * presents (found 2026-10-14). The token still refreshes and still passes
 * `/ping/whoami`, but every data call returns 403
 * `forbidden.insufficient_permissions`. Nothing in the refresh path fails, so
 * the connection used to stay `active` while sync quietly stopped and the
 * settings page showed an empty account picker instead of Reconnect.
 *
 * Not to be confused with `forbidden.verification_required`, which Monzo
 * returns for a `since` older than 89 days on a healthy grant.
 */
export class MonzoAccessLapsedError extends Error {
  constructor() {
    super('Monzo connection needs reconnecting.');
    this.name = 'MonzoAccessLapsedError';
  }
}

function isAccessLapsed(status: number, body: unknown): boolean {
  return (
    status === 403 &&
    (body as { code?: unknown } | null)?.code === 'forbidden.insufficient_permissions'
  );
}

async function markNeedsReauth(connectionId: string): Promise<void> {
  await db
    .update(bankConnections)
    .set({ status: 'needs_reauth', updatedAt: new Date() })
    .where(eq(bankConnections.id, connectionId));
}

/**
 * Whether this token can actually read account data, not just authenticate.
 * Used before flipping a `needs_reauth` connection back to `active`: after the
 * 90-day lapse the refresh still succeeds, so a successful refresh alone would
 * resurrect a connection that can't sync.
 */
async function hasDataAccess(accessToken: string): Promise<boolean> {
  const res = await fetch(`${MONZO_API}/accounts`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.ok) return true;
  const body = await res.json().catch(() => null);
  // Only a confirmed lapse counts as no access; a 429/5xx is not evidence.
  return !isAccessLapsed(res.status, body);
}

/**
 * Does the actual token-endpoint call, holding a row lock for the duration so
 * concurrent callers (a Monzo webhook per transaction, the daily cron, "Sync
 * now", a page render) serialise instead of racing. Monzo refresh tokens are
 * single-use — the first refresh rotates it, so a second caller reusing the
 * now-stale token would otherwise get rejected. A caller that was blocked on
 * the lock re-reads the row after it's released and finds the fresh token
 * already in place, so it never calls Monzo with the stale one.
 *
 * Returns a result instead of throwing so the caller decides what a failure
 * means — only `deadGrant` (400/401, an actually-revoked grant) should ever
 * flip the connection to `needs_reauth`. A 429/5xx/network error is transient
 * and must not: that misclassification is what previously let one sync's
 * transient failure kill a connection another sync had just fixed.
 */
async function attemptRefresh(connectionId: string): Promise<RefreshResult> {
  const clientId = process.env.MONZO_CLIENT_ID;
  const clientSecret = process.env.MONZO_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return { ok: false, deadGrant: false, error: 'Missing MONZO_CLIENT_ID/MONZO_CLIENT_SECRET.' };
  }

  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(bankConnections)
      .where(eq(bankConnections.id, connectionId))
      .for('update');
    if (!locked) return { ok: false, deadGrant: false, error: 'Monzo connection no longer exists.' };

    // Another caller refreshed while we waited for the row lock.
    if (locked.status === 'active' && locked.accessTokenExpiresAt.getTime() - Date.now() > 60_000) {
      return { ok: true, connection: locked };
    }

    const res = await fetch(`${MONZO_API}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: locked.refreshToken,
      }),
    });
    const json = await res.json();

    if (!res.ok) {
      return {
        ok: false,
        deadGrant: res.status === 400 || res.status === 401,
        error: `Monzo token refresh failed: ${json.error ?? res.status}`,
      };
    }

    // The new refresh token must be saved whatever happens next: the old one
    // is already spent. Status only goes back to active if data access works.
    const status =
      locked.status === 'needs_reauth' && !(await hasDataAccess(json.access_token))
        ? 'needs_reauth'
        : 'active';
    const [updated] = await tx
      .update(bankConnections)
      .set({
        accessToken: json.access_token,
        refreshToken: json.refresh_token ?? locked.refreshToken,
        accessTokenExpiresAt: new Date(Date.now() + json.expires_in * 1000),
        status,
        updatedAt: new Date(),
      })
      .where(eq(bankConnections.id, locked.id))
      .returning();
    if (status === 'needs_reauth') {
      return { ok: false, deadGrant: false, error: new MonzoAccessLapsedError().message };
    }
    return { ok: true, connection: updated! };
  });
}

/**
 * Refreshes the access token if it's expired or about to (within a minute).
 * Also retried for a connection already marked `needs_reauth` — the mark can
 * be a stale false-positive from the old racy logic, and retrying costs
 * nothing but one token-endpoint call.
 *
 * A connection that was already `needs_reauth` going in never throws on a
 * failed retry — it's returned unchanged so callers keep treating it as "not
 * connected" (the settings page shows Reconnect, sync/reconcile report a
 * friendly error) rather than crashing. A connection that was `active` and
 * unexpectedly failed to refresh still throws, preserving the original
 * "this is unexpected" signal for its callers.
 */
async function refreshIfNeeded(connection: BankConnection): Promise<BankConnection> {
  const alreadyNeedsReauth = connection.status === 'needs_reauth';
  const msUntilExpiry = connection.accessTokenExpiresAt.getTime() - Date.now();
  if (!alreadyNeedsReauth && msUntilExpiry > 60_000) return connection;

  const result = await attemptRefresh(connection.id);
  if (result.ok) return result.connection;

  if (result.deadGrant) await markNeedsReauth(connection.id);
  if (alreadyNeedsReauth) return connection;
  throw new Error(result.error);
}

/** Most recent bank connection for this user, with its access token refreshed if needed. */
export async function getActiveConnection(userId: string): Promise<BankConnection | null> {
  const [connection] = await db
    .select()
    .from(bankConnections)
    .where(eq(bankConnections.userId, userId))
    .orderBy(desc(bankConnections.createdAt))
    .limit(1);
  if (!connection) return null;
  return refreshIfNeeded(connection);
}

const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  uk_retail: 'Personal account',
  uk_retail_joint: 'Joint account',
  uk_business: 'Business account',
  uk_rewards: 'Rewards account',
  uk_prepaid: 'Prepaid account',
};

/**
 * Monzo's own `description` field is sometimes a real name (a business
 * account's registered name) and sometimes an internal id it isn't meant for
 * display — a standard personal account's `description` is literally the
 * owner's user id (`user_...`), and rewards accounts use `rewardsoptin_...`.
 * Treat anything shaped like `word_longalphanumeric` as the latter and fall
 * back to a friendly label for the account type instead.
 */
function looksLikeInternalId(s: string): boolean {
  return /^[a-z]+_[a-zA-Z0-9]{10,}$/.test(s);
}

/** Returns null when Monzo access has lapsed (connection is marked `needs_reauth`). */
export async function listMonzoAccounts(
  connection: BankConnection,
): Promise<{ id: string; description: string; type: string }[] | null> {
  const res = await fetch(`${MONZO_API}/accounts`, {
    headers: { Authorization: `Bearer ${connection.accessToken}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    if (isAccessLapsed(res.status, body)) {
      await markNeedsReauth(connection.id);
      return null;
    }
    return [];
  }
  const json = await res.json();
  const accounts = (json.accounts ?? []) as {
    id: string;
    description: string;
    type: string;
    closed?: boolean;
  }[];

  return accounts
    .filter((a) => !a.closed)
    .map((a) => ({
      id: a.id,
      type: a.type,
      description: looksLikeInternalId(a.description)
        ? (ACCOUNT_TYPE_LABEL[a.type] ?? a.type)
        : a.description,
    }));
}

/**
 * Monzo's balance for one account. `balanceMinor` is the current-account
 * balance **excluding** Pots — the figure the app's running tally is meant to
 * match, since Pot moves are deliberately not tracked. `totalBalanceMinor`
 * includes Pots, returned only for context/display. Both are already in minor
 * units (pence). Returns null on any non-OK response so callers can treat a
 * balance check as best-effort and never break sync on it.
 */
export async function getBalance(
  connection: BankConnection,
  monzoAccountId: string,
): Promise<{ balanceMinor: number; totalBalanceMinor: number; currency: string } | null> {
  const params = new URLSearchParams({ account_id: monzoAccountId });
  const res = await fetch(`${MONZO_API}/balance?${params.toString()}`, {
    headers: { Authorization: `Bearer ${connection.accessToken}` },
  });
  if (!res.ok) return null;
  const json = await res.json();
  if (typeof json.balance !== 'number') return null;
  return {
    balanceMinor: json.balance,
    totalBalanceMinor: typeof json.total_balance === 'number' ? json.total_balance : json.balance,
    currency: json.currency ?? 'GBP',
  };
}

/** A Monzo Pot, as `GET /pots` lists it. */
export type MonzoPot = { id: string; name: string; deleted: boolean };

/**
 * The pots hanging off one current account. Best-effort like `getBalance`:
 * null on any failure, so a flaky call leaves a pot unmatched for now rather
 * than breaking sync.
 */
export async function listPots(
  connection: BankConnection,
  monzoAccountId: string,
): Promise<MonzoPot[] | null> {
  const params = new URLSearchParams({ current_account_id: monzoAccountId });
  const res = await fetch(`${MONZO_API}/pots?${params.toString()}`, {
    headers: { Authorization: `Bearer ${connection.accessToken}` },
  });
  if (!res.ok) return null;
  const json = await res.json();
  if (!Array.isArray(json.pots)) return null;
  return json.pots.map((p: { id: string; name: string; deleted?: boolean }) => ({
    id: p.id,
    name: p.name,
    deleted: Boolean(p.deleted),
  }));
}

/** Monzo's maximum page size for `/transactions`. Asking for more is ignored. */
const TRANSACTIONS_PAGE_SIZE = 100;

/**
 * Runaway guard, not a coverage limit. 100 pages is 10,000 transactions over a
 * window capped at 89 days — far past any real account. If this is ever hit,
 * paging isn't terminating and truncating silently would be the worse failure,
 * so it throws.
 */
const MAX_TRANSACTION_PAGES = 100;

/**
 * Every transaction on one account since `since`, following Monzo's pagination
 * to the end.
 *
 * **This used to take the first page and stop** (2026-08-16). Monzo caps a
 * response at 100 transactions, so any window holding more came back
 * truncated, with nothing in the payload saying so. Sync mostly got away with
 * it because its window is minutes wide and the cursor picked up the rest next
 * time. Reconciliation did not: it compares the app's *whole* window against
 * this list, so every transaction past the first hundred looked like a row
 * Monzo had never heard of. The balance check listed 173 phantom
 * "In the app, not in Monzo's window" rows and buried a small real gap
 * under a large unexplained remainder.
 *
 * Monzo accepts a transaction id as `since` and returns what follows it,
 * exclusive, so paging can't duplicate or skip a row.
 */
export async function listMonzoTransactions(
  connection: BankConnection,
  monzoAccountId: string,
  since: Date,
): Promise<MonzoTransaction[]> {
  const all: MonzoTransaction[] = [];
  let cursor = since.toISOString();

  for (let page = 0; page < MAX_TRANSACTION_PAGES; page++) {
    const params = new URLSearchParams({
      account_id: monzoAccountId,
      'expand[]': 'merchant',
      since: cursor,
      limit: String(TRANSACTIONS_PAGE_SIZE),
    });
    const res = await fetch(`${MONZO_API}/transactions?${params.toString()}`, {
      headers: { Authorization: `Bearer ${connection.accessToken}` },
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      if (isAccessLapsed(res.status, body)) {
        await markNeedsReauth(connection.id);
        throw new MonzoAccessLapsedError();
      }
      throw new Error(`Monzo transactions fetch failed: ${res.status} ${JSON.stringify(body)}`);
    }

    const json = await res.json();
    const batch: MonzoTransaction[] = json.transactions ?? [];
    all.push(...batch);

    // A short page is the last page.
    if (batch.length < TRANSACTIONS_PAGE_SIZE) return all;
    cursor = batch[batch.length - 1]!.id;
  }

  throw new Error(
    `Monzo transactions paging did not terminate after ${MAX_TRANSACTION_PAGES} pages.`,
  );
}

/**
 * Registers a Monzo webhook (transaction.created, among others) for one
 * account. Failure is non-fatal to the caller — real-time sync is additive
 * on top of the cron/manual-sync fallback, never a hard requirement.
 */
export async function registerWebhook(
  connection: BankConnection,
  monzoAccountId: string,
  url: string,
): Promise<string | null> {
  const res = await fetch(`${MONZO_API}/webhooks`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${connection.accessToken}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ account_id: monzoAccountId, url }),
  });
  if (!res.ok) return null;
  const json = await res.json();
  return json.webhook?.id ?? null;
}

/** Best-effort cleanup — swallow errors, never block unlink/disconnect on this. */
export async function deleteWebhook(connection: BankConnection, webhookId: string): Promise<void> {
  try {
    await fetch(`${MONZO_API}/webhooks/${webhookId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${connection.accessToken}` },
    });
  } catch {
    // Best-effort — a stray webhook left on Monzo's side is harmless (it can
    // only ever trigger a re-sync via our own authenticated fetch).
  }
}

export async function whoami(accessToken: string): Promise<string | null> {
  const res = await fetch(`${MONZO_API}/ping/whoami`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  const json = await res.json();
  return json.user_id ?? null;
}
