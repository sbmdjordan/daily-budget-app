import type { MonzoTransaction } from './client';

/**
 * Pure reconciliation logic — no DB, no network. Given the app's stored
 * balance for a Monzo-linked account, Monzo's real balance, and both
 * transaction sets over the same window, it works out *where* the two have
 * drifted apart and offers the most likely single cause.
 *
 * Why this is needed at all: the app keeps `balance_minor` as a running tally,
 * set once to match Monzo at link time and only ever nudged per transaction.
 * It is never re-derived from Monzo. So a single missed transaction, an amount
 * that changed after settlement, or money resting in a Pot (Pot moves are
 * deliberately not synced) makes the two drift and stay drifted, silently.
 */

/** A Monzo pot deposit/withdrawal — deliberately skipped by sync. */
export function isPotMove(txn: Pick<MonzoTransaction, 'scheme'>): boolean {
  return txn.scheme === 'uk_retail_pot';
}

export function isDecline(txn: Pick<MonzoTransaction, 'decline_reason'>): boolean {
  return Boolean(txn.decline_reason);
}

/**
 * Would sync import this transaction? True for anything that moves real money
 * and isn't a Pot move or a decline. This is the single source of truth for
 * "should be in the app" — `sync.ts`'s `shouldSkip` is its inverse.
 */
export function isTrackable(
  txn: Pick<MonzoTransaction, 'scheme' | 'decline_reason' | 'amount'>,
): boolean {
  return !isDecline(txn) && !isPotMove(txn) && txn.amount !== 0;
}

/** Effect a stored app row has on its account balance, in Monzo's signed
 * convention (negative = money out, positive = money in). Synced rows are
 * `spend` or `income`, or a `transfer` OUT of this account when a payday
 * "Mark paid" matched a Monzo payment (rows here are this account's own, so a
 * transfer is always outgoing). Anything else is handled defensively. */
export function signedAppEffect(row: { type: string; amountMinor: number }): number {
  if (row.type === 'spend' || row.type === 'transfer') return -row.amountMinor;
  return row.amountMinor; // income (and, defensively, anything else)
}

export type AppRow = {
  id: string;
  type: string;
  amountMinor: number; // unsigned, as stored
  externalId: string | null;
  source: string;
  date: string;
  payee: string | null;
};

export type ReconcileTxn = {
  externalId: string;
  amountMinor: number; // signed, Monzo convention
  date: string;
  payee: string | null;
  driftContributionMinor: number; // how this item moves (appBalance − monzoBalance)
};

export type AmountMismatch = {
  externalId: string;
  date: string;
  payee: string | null;
  appAmountMinor: number; // signed effect the app recorded
  monzoAmountMinor: number; // signed amount Monzo actually settled
  driftContributionMinor: number; // appEffect − monzoAmount
};

export type ReconcileInput = {
  appBalanceMinor: number;
  monzoBalanceMinor: number; // Monzo `balance` — excludes Pots
  monzoTotalBalanceMinor: number; // Monzo `total_balance` — includes Pots
  appRows: AppRow[]; // this account's rows in the window
  monzoTxns: MonzoTransaction[]; // Monzo txns in the same window
};

export type ReconcileReport = {
  appBalanceMinor: number;
  monzoBalanceMinor: number;
  monzoTotalBalanceMinor: number;
  /** appBalance − monzoBalance. Negative ⇒ Monzo shows more than the app. */
  driftMinor: number;
  /** Σ of Pot-move amounts (signed). Its effect on drift is the negative of this. */
  netPotFlowMinor: number;
  potMoveCount: number;
  /** Trackable Monzo txns with no matching app row. */
  missingFromApp: ReconcileTxn[];
  /** Matched by external id, but the amount the app stored differs from Monzo. */
  amountMismatches: AmountMismatch[];
  /** Synced app rows whose external id is absent from Monzo's window (reversed/removed on Monzo, or a stale row). */
  orphanAppRows: AppRow[];
  /** Sum of drift we could attribute to concrete causes above. */
  explainedMinor: number;
  /** driftMinor − explainedMinor. Non-zero ⇒ something else (e.g. the opening balance at link, or a still-pending txn). */
  unexplainedMinor: number;
  reconciles: boolean;
  likelyCause: string;
};

function gbp(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  return `${sign}£${(abs / 100).toFixed(2)}`;
}

export function reconcileTransactions(input: ReconcileInput): ReconcileReport {
  const { appBalanceMinor, monzoBalanceMinor, monzoTotalBalanceMinor, appRows, monzoTxns } = input;

  const driftMinor = appBalanceMinor - monzoBalanceMinor;

  // Index the app's synced rows by Monzo's external id.
  const appByExt = new Map<string, AppRow>();
  for (const row of appRows) {
    if (row.source === 'monzo' && row.externalId) appByExt.set(row.externalId, row);
  }

  // Pot moves the app has no row for move Monzo's balance but never the app's,
  // so their contribution to (appBalance − monzoBalance) is the negative of
  // their net signed flow. A withdrawal the app DID record (a transfer out of
  // the pot, passed in as an income-shaped row) moved both, so it contributes
  // nothing here and is only compared on amount like any other synced row.
  const allPotTxns = monzoTxns.filter(isPotMove);
  const potIds = new Set(allPotTxns.map((t) => t.id));
  const potTxns = allPotTxns.filter((t) => !appByExt.has(t.id));
  const netPotFlowMinor = potTxns.reduce((sum, t) => sum + t.amount, 0);
  const potDriftContribution = -netPotFlowMinor;
  const monzoTrackableIds = new Set(monzoTxns.filter(isTrackable).map((t) => t.id));

  const missingFromApp: ReconcileTxn[] = [];
  const amountMismatches: AmountMismatch[] = [];

  for (const txn of monzoTxns) {
    if (!isTrackable(txn) && !(isPotMove(txn) && appByExt.has(txn.id))) continue;
    const appRow = appByExt.get(txn.id);
    const payee = txn.merchant?.name || txn.description || null;
    if (!appRow) {
      // In Monzo, never imported → app is short by exactly this txn's amount.
      missingFromApp.push({
        externalId: txn.id,
        amountMinor: txn.amount,
        date: txn.created.slice(0, 10),
        payee,
        driftContributionMinor: -txn.amount,
      });
      continue;
    }
    const appEffect = signedAppEffect(appRow);
    if (appEffect !== txn.amount) {
      amountMismatches.push({
        externalId: txn.id,
        date: appRow.date,
        payee: appRow.payee ?? payee,
        appAmountMinor: appEffect,
        monzoAmountMinor: txn.amount,
        driftContributionMinor: appEffect - txn.amount,
      });
    }
  }

  // Synced app rows Monzo no longer shows in-window (reversed/removed on their
  // side, or a stale/mis-tagged row). Money the app counts that Monzo doesn't.
  const orphanAppRows = appRows.filter(
    (r) =>
      r.source === 'monzo' &&
      r.externalId != null &&
      !monzoTrackableIds.has(r.externalId) &&
      !potIds.has(r.externalId),
  );
  const orphanDriftContribution = orphanAppRows.reduce((s, r) => s + signedAppEffect(r), 0);

  const missingDrift = missingFromApp.reduce((s, t) => s + t.driftContributionMinor, 0);
  const mismatchDrift = amountMismatches.reduce((s, m) => s + m.driftContributionMinor, 0);

  // Biggest mover first, in every list. The row that caused the gap is the one
  // worth seeing, and the screen only has room for a few — ordering by how much
  // each one actually shifts the balance puts the culprit at the top instead of
  // wherever the database happened to return it.
  const byImpact = (a: number, b: number) => Math.abs(b) - Math.abs(a);
  missingFromApp.sort((a, b) => byImpact(a.driftContributionMinor, b.driftContributionMinor));
  amountMismatches.sort((a, b) => byImpact(a.driftContributionMinor, b.driftContributionMinor));
  orphanAppRows.sort((a, b) => byImpact(signedAppEffect(a), signedAppEffect(b)));

  const explainedMinor =
    potDriftContribution + missingDrift + mismatchDrift + orphanDriftContribution;
  const unexplainedMinor = driftMinor - explainedMinor;
  const reconciles = unexplainedMinor === 0;

  return {
    appBalanceMinor,
    monzoBalanceMinor,
    monzoTotalBalanceMinor,
    driftMinor,
    netPotFlowMinor,
    potMoveCount: potTxns.length,
    missingFromApp,
    amountMismatches,
    orphanAppRows,
    explainedMinor,
    unexplainedMinor,
    reconciles,
    likelyCause: describeLikelyCause({
      driftMinor,
      potDriftContribution,
      potMoveCount: potTxns.length,
      missingFromApp,
      amountMismatches,
      explainedMinor,
      unexplainedMinor,
    }),
  };
}

function describeLikelyCause(x: {
  driftMinor: number;
  potDriftContribution: number;
  potMoveCount: number;
  missingFromApp: ReconcileTxn[];
  amountMismatches: AmountMismatch[];
  explainedMinor: number;
  unexplainedMinor: number;
}): string {
  const { driftMinor } = x;
  if (driftMinor === 0) return 'The app matches Monzo exactly — nothing to reconcile.';

  const higher = driftMinor > 0 ? 'the app shows more than Monzo' : 'Monzo shows more than the app';
  const head = `The app is ${gbp(Math.abs(driftMinor))} out (${higher}).`;

  // Single Pot cause. Net Pot flow is the negative of its drift contribution.
  if (x.potMoveCount > 0 && x.potDriftContribution === driftMinor) {
    return `${head} It's fully accounted for by money that moved through a Pot (net ${gbp(
      -x.potDriftContribution,
    )} in/out), which the app doesn't track. This isn't a bug — it's the Pot balance the app can't see.`;
  }
  // Single missing transaction.
  const soleMissing = x.missingFromApp.find((t) => t.driftContributionMinor === driftMinor);
  if (soleMissing && x.missingFromApp.length + x.amountMismatches.length >= 1) {
    return `${head} It matches one Monzo transaction that wasn't imported: ${
      soleMissing.payee ?? 'unknown'
    }, ${soleMissing.date}, ${gbp(soleMissing.amountMinor)}. Re-syncing or adding it clears the gap.`;
  }
  // Single amount mismatch.
  const soleMismatch = x.amountMismatches.find((m) => m.driftContributionMinor === driftMinor);
  if (soleMismatch) {
    return `${head} It matches one transaction whose amount differs from Monzo: ${
      soleMismatch.payee ?? 'unknown'
    }, ${soleMismatch.date} — app has ${gbp(soleMismatch.appAmountMinor)}, Monzo settled ${gbp(
      soleMismatch.monzoAmountMinor,
    )}. Correcting that row clears the gap.`;
  }
  // Fully explained by a combination.
  if (x.unexplainedMinor === 0) {
    return `${head} It's fully explained by the ${
      x.missingFromApp.length + x.amountMismatches.length + (x.potMoveCount > 0 ? 1 : 0)
    } item(s) listed below.`;
  }
  // Partly (or not) explained.
  const explainedPart =
    x.explainedMinor !== 0 ? ` ${gbp(x.explainedMinor)} is explained below; ` : ' ';
  return `${head}${explainedPart}${gbp(
    x.unexplainedMinor,
  )} isn't tied to any transaction — most likely the opening balance set at link time was slightly off, or a transaction was still pending when you linked.`;
}
