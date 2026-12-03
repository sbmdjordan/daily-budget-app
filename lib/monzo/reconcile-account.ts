import { and, eq, gte, isNotNull } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { financialAccounts, transactions, type BankConnection } from '@/lib/db/schema';
import { toYmd } from '@/lib/date';
import { getUserTimezone } from '@/lib/user/timezone';
import { getActiveConnection, getBalance, listMonzoTransactions } from './client';
import { reconcileTransactions, type AppRow, type ReconcileReport } from './reconcile';

export type ReconcileOutcome =
  | { ok: true; accountName: string; report: ReconcileReport }
  | { ok: false; error: string };

/** How far back Monzo lets us pull transactions once the auth grant is a few
 * minutes old. Beyond this the window is clamped and the reconciliation can
 * only cover recent activity — surfaced to the user rather than failing. */
const MONZO_HISTORY_LIMIT_DAYS = 89;

/**
 * Reconcile one Monzo-linked account against Monzo's live balance and
 * transactions. Read-only: it fetches, compares, and returns a report — it
 * never writes to the ledger or the balance. Safe to run against production.
 */
export async function reconcileAccount(
  userId: string,
  financialAccountId: string,
): Promise<ReconcileOutcome> {
  const [account] = await db
    .select()
    .from(financialAccounts)
    .where(and(eq(financialAccounts.id, financialAccountId), eq(financialAccounts.userId, userId)))
    .limit(1);

  if (!account) return { ok: false, error: 'Account not found.' };
  if (!account.monzoAccountId || !account.bankConnectionId) {
    return { ok: false, error: 'This account is not linked to Monzo.' };
  }

  const connection = await getActiveConnection(userId);
  if (!connection || connection.status !== 'active') {
    return { ok: false, error: 'Monzo connection needs reconnecting.' };
  }

  const balance = await getBalance(connection, account.monzoAccountId);
  if (!balance) return { ok: false, error: "Couldn't read the balance from Monzo. Try again." };

  // Reconcile from the account's sync cutoff — the point at which the app's
  // running tally last matched Monzo — clamped to Monzo's history limit.
  const cutoff = windowStart(account.syncFromDate);
  let monzoTxns;
  try {
    monzoTxns = await listMonzoTransactions(connection, account.monzoAccountId, cutoff);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Monzo transaction fetch failed.' };
  }

  // Stored dates are calendar days in the user's zone, so the cutoff has to be
  // read in that zone too — in UTC it can land a day late and leave a genuine
  // transaction out of the comparison, which reads as unexplained drift.
  const cutoffYmd = toYmd(cutoff, await getUserTimezone(userId));
  const rows = await db
    .select({
      id: transactions.id,
      type: transactions.type,
      amountMinor: transactions.amountMinor,
      externalId: transactions.externalId,
      source: transactions.source,
      date: transactions.date,
      payee: transactions.payee,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.accountId, financialAccountId),
        gte(transactions.date, cutoffYmd),
      ),
    );

  // Pot withdrawals the app recorded are transfers INTO this account, filed
  // under the pot, so the query above can't see them. Pass them as income: that
  // is the effect they had on this balance.
  const potRows = await db
    .select({
      id: transactions.id,
      amountMinor: transactions.amountMinor,
      externalId: transactions.externalId,
      source: transactions.source,
      date: transactions.date,
      payee: transactions.payee,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, 'transfer'),
        eq(transactions.transferAccountId, financialAccountId),
        eq(transactions.source, 'monzo'),
        isNotNull(transactions.externalId),
        gte(transactions.date, cutoffYmd),
      ),
    );

  const report = reconcileTransactions({
    appBalanceMinor: account.balanceMinor,
    monzoBalanceMinor: balance.balanceMinor,
    monzoTotalBalanceMinor: balance.totalBalanceMinor,
    appRows: [...(rows as AppRow[]), ...potRows.map((r) => ({ ...r, type: 'income' }))],
    monzoTxns,
  });

  // Record the drift we just measured so the app can flag it without another
  // live Monzo call (see captureDrift). This is the only write, and it only
  // touches the two reconciliation bookkeeping columns.
  await db
    .update(financialAccounts)
    .set({ lastReconciledDriftMinor: report.driftMinor, lastReconciledAt: new Date() })
    .where(eq(financialAccounts.id, financialAccountId));

  return { ok: true, accountName: account.name, report };
}

function windowStart(syncFromDate: string | null): Date {
  const limit = new Date(Date.now() - MONZO_HISTORY_LIMIT_DAYS * 24 * 60 * 60 * 1000);
  if (!syncFromDate) return limit;
  const cutoff = new Date(`${syncFromDate}T00:00:00.000Z`);
  return cutoff > limit ? cutoff : limit;
}

/**
 * Best-effort drift check run at the end of every sync. Fetches Monzo's live
 * balance, compares it to the app's freshly-updated tally, and stores the gap
 * so the UI can flag it the moment it appears — turning silent, slowly
 * accumulating drift into a same-day signal. Never throws: a failure here must
 * never break a sync.
 */
export async function captureDrift(
  financialAccountId: string,
  monzoAccountId: string,
  connection: BankConnection,
): Promise<void> {
  try {
    const balance = await getBalance(connection, monzoAccountId);
    if (!balance) return;
    const [account] = await db
      .select({ balanceMinor: financialAccounts.balanceMinor })
      .from(financialAccounts)
      .where(eq(financialAccounts.id, financialAccountId))
      .limit(1);
    if (!account) return;
    await db
      .update(financialAccounts)
      .set({
        lastReconciledDriftMinor: account.balanceMinor - balance.balanceMinor,
        lastReconciledAt: new Date(),
      })
      .where(eq(financialAccounts.id, financialAccountId));
  } catch {
    // Best-effort only — drift flagging is additive on top of sync, never a
    // requirement for it.
  }
}
