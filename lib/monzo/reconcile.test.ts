import { describe, it, expect } from 'vitest';
import type { MonzoTransaction } from './client';
import {
  isDecline,
  isPotMove,
  isTrackable,
  reconcileTransactions,
  signedAppEffect,
  type AppRow,
} from './reconcile';

function mtx(over: Partial<MonzoTransaction> & { id: string; amount: number }): MonzoTransaction {
  return {
    created: '2026-07-10T12:00:00.000Z',
    description: 'Test',
    merchant: null,
    ...over,
  };
}

function appRow(over: Partial<AppRow> & { id: string }): AppRow {
  return {
    type: 'spend',
    amountMinor: 0,
    externalId: null,
    source: 'monzo',
    date: '2026-07-10',
    payee: null,
    ...over,
  };
}

describe('predicates', () => {
  it('identifies pot moves, declines and trackable txns', () => {
    expect(isPotMove(mtx({ id: 'a', amount: -100, scheme: 'uk_retail_pot' }))).toBe(true);
    expect(isPotMove(mtx({ id: 'a', amount: -100, scheme: 'payport_faster_payments' }))).toBe(false);
    expect(isDecline(mtx({ id: 'a', amount: -100, decline_reason: 'INSUFFICIENT_FUNDS' }))).toBe(true);

    // The inverse of sync.ts shouldSkip: pot / decline / zero-amount are NOT trackable.
    expect(isTrackable(mtx({ id: 'a', amount: -100 }))).toBe(true);
    expect(isTrackable(mtx({ id: 'a', amount: -100, scheme: 'uk_retail_pot' }))).toBe(false);
    expect(isTrackable(mtx({ id: 'a', amount: 0 }))).toBe(false);
    expect(isTrackable(mtx({ id: 'a', amount: -100, decline_reason: 'X' }))).toBe(false);
  });

  it('signs app effects in Monzo convention', () => {
    expect(signedAppEffect({ type: 'spend', amountMinor: 500 })).toBe(-500);
    expect(signedAppEffect({ type: 'income', amountMinor: 500 })).toBe(500);
    // A payday transfer matched to a Monzo payment is money out of this account.
    expect(signedAppEffect({ type: 'transfer', amountMinor: 500 })).toBe(-500);
  });
});

describe('reconcileTransactions', () => {
  it('reports in-sync when balances match and nothing is outstanding', () => {
    const r = reconcileTransactions({
      appBalanceMinor: 10064,
      monzoBalanceMinor: 10064,
      monzoTotalBalanceMinor: 15064,
      appRows: [],
      monzoTxns: [],
    });
    expect(r.driftMinor).toBe(0);
    expect(r.reconciles).toBe(true);
    expect(r.likelyCause).toMatch(/matches Monzo exactly/i);
  });

  it('pins the 64p to a Monzo income the app never imported', () => {
    const r = reconcileTransactions({
      appBalanceMinor: 10000,
      monzoBalanceMinor: 10064, // Monzo shows 64p more
      monzoTotalBalanceMinor: 10064,
      appRows: [],
      monzoTxns: [mtx({ id: 'm1', amount: 64, description: 'Refund from Amazon' })],
    });
    expect(r.driftMinor).toBe(-64);
    expect(r.missingFromApp).toHaveLength(1);
    expect(r.missingFromApp[0]!.externalId).toBe('m1');
    expect(r.reconciles).toBe(true);
    expect(r.unexplainedMinor).toBe(0);
    expect(r.likelyCause).toMatch(/wasn't imported/i);
  });

  it('attributes the 64p to net Pot flow the app cannot see', () => {
    const r = reconcileTransactions({
      appBalanceMinor: 10000,
      monzoBalanceMinor: 10064, // a pot withdrawal put 64p back into the current account
      monzoTotalBalanceMinor: 10064,
      appRows: [],
      monzoTxns: [mtx({ id: 'p1', amount: 64, scheme: 'uk_retail_pot' })],
    });
    expect(r.driftMinor).toBe(-64);
    expect(r.netPotFlowMinor).toBe(64);
    expect(r.potMoveCount).toBe(1);
    expect(r.missingFromApp).toHaveLength(0); // pot moves are not "missing", they're by-design skipped
    expect(r.reconciles).toBe(true);
    expect(r.likelyCause).toMatch(/Pot/);
  });

  it('catches an amount that settled lower than the app recorded (FX)', () => {
    const r = reconcileTransactions({
      appBalanceMinor: 10000, // app booked a £5.00 spend
      monzoBalanceMinor: 10064, // Monzo only took £4.36
      monzoTotalBalanceMinor: 10064,
      appRows: [
        appRow({ id: 'a1', type: 'spend', amountMinor: 500, externalId: 'm1', payee: 'Cafe Paris' }),
      ],
      monzoTxns: [mtx({ id: 'm1', amount: -436, merchant: { name: 'Cafe Paris' } })],
    });
    expect(r.driftMinor).toBe(-64);
    expect(r.amountMismatches).toHaveLength(1);
    expect(r.amountMismatches[0]!.appAmountMinor).toBe(-500);
    expect(r.amountMismatches[0]!.monzoAmountMinor).toBe(-436);
    expect(r.amountMismatches[0]!.driftContributionMinor).toBe(-64);
    expect(r.reconciles).toBe(true);
    expect(r.likelyCause).toMatch(/amount differs/i);
  });

  it('leaves a remainder unexplained when it maps to no transaction (opening balance)', () => {
    const r = reconcileTransactions({
      appBalanceMinor: 10000,
      monzoBalanceMinor: 10064,
      monzoTotalBalanceMinor: 10064,
      appRows: [],
      monzoTxns: [],
    });
    expect(r.driftMinor).toBe(-64);
    expect(r.unexplainedMinor).toBe(-64);
    expect(r.reconciles).toBe(false);
    expect(r.likelyCause).toMatch(/opening balance/i);
  });

  it('flags a synced app row Monzo no longer shows (orphan)', () => {
    const r = reconcileTransactions({
      appBalanceMinor: 10064, // app counts a £2.00 spend Monzo reversed
      monzoBalanceMinor: 10264,
      monzoTotalBalanceMinor: 10264,
      appRows: [appRow({ id: 'a1', type: 'spend', amountMinor: 200, externalId: 'gone', payee: 'X' })],
      monzoTxns: [],
    });
    expect(r.orphanAppRows).toHaveLength(1);
    expect(r.driftMinor).toBe(-200);
    // orphan drift contribution = its app effect (-200) → fully explains the gap
    expect(r.unexplainedMinor).toBe(0);
  });

  it('does not flag a matched row with an equal amount', () => {
    const r = reconcileTransactions({
      appBalanceMinor: 9500,
      monzoBalanceMinor: 9500,
      monzoTotalBalanceMinor: 9500,
      appRows: [appRow({ id: 'a1', type: 'spend', amountMinor: 500, externalId: 'm1' })],
      monzoTxns: [mtx({ id: 'm1', amount: -500 })],
    });
    expect(r.amountMismatches).toHaveLength(0);
    expect(r.missingFromApp).toHaveLength(0);
    expect(r.reconciles).toBe(true);
  });
});

describe('ordering by impact', () => {
  // A balance check once listed 173 rows and buried the one that mattered. The screen only shows the first few, so the biggest mover has
  // to come first or the culprit is on a page nobody scrolls to.
  it('puts the biggest mover first in every list', () => {
    const r = reconcileTransactions({
      appBalanceMinor: 0,
      monzoBalanceMinor: 0,
      monzoTotalBalanceMinor: 0,
      appRows: [
        appRow({ id: 'small', externalId: 'gone-small', amountMinor: 100 }),
        appRow({ id: 'big', externalId: 'gone-big', amountMinor: 9000 }),
        appRow({ id: 'mid', externalId: 'gone-mid', amountMinor: 2500 }),
        // Matched by id, but the app stored a different amount from Monzo.
        appRow({ id: 'm1', externalId: 'mm-small', amountMinor: 110 }),
        appRow({ id: 'm2', externalId: 'mm-big', amountMinor: 5000 }),
      ],
      monzoTxns: [
        mtx({ id: 'missing-small', amount: -250 }),
        mtx({ id: 'missing-big', amount: -7500 }),
        mtx({ id: 'mm-small', amount: -100 }),
        mtx({ id: 'mm-big', amount: -1000 }),
      ],
    });

    expect(r.missingFromApp.map((m) => m.externalId)).toEqual(['missing-big', 'missing-small']);
    expect(r.amountMismatches.map((m) => m.externalId)).toEqual(['mm-big', 'mm-small']);
    expect(r.orphanAppRows.map((o) => o.id)).toEqual(['big', 'mid', 'small']);
  });
});

describe('pot withdrawals the app has recorded', () => {
  const withdrawal = mtx({ id: 'pot1', amount: 5000, scheme: 'uk_retail_pot' });
  // A transfer out of the pot, passed in income-shaped (what it did to this account).
  const mirror = appRow({ id: 'r1', type: 'income', amountMinor: 5000, externalId: 'pot1' });

  it('counts an unrecorded withdrawal as pot drift, as before', () => {
    const r = reconcileTransactions({
      appBalanceMinor: 10000,
      monzoBalanceMinor: 15000,
      monzoTotalBalanceMinor: 15000,
      appRows: [],
      monzoTxns: [withdrawal],
    });
    expect(r.driftMinor).toBe(-5000);
    expect(r.potMoveCount).toBe(1);
    expect(r.reconciles).toBe(true);
  });

  it('counts a recorded withdrawal as nothing: both balances moved', () => {
    const r = reconcileTransactions({
      appBalanceMinor: 15000,
      monzoBalanceMinor: 15000,
      monzoTotalBalanceMinor: 15000,
      appRows: [mirror],
      monzoTxns: [withdrawal],
    });
    expect(r.driftMinor).toBe(0);
    expect(r.potMoveCount).toBe(0);
    expect(r.orphanAppRows).toHaveLength(0);
    expect(r.amountMismatches).toHaveLength(0);
    expect(r.reconciles).toBe(true);
  });

  it('flags a recorded withdrawal whose amount differs from Monzo', () => {
    const r = reconcileTransactions({
      appBalanceMinor: 14000,
      monzoBalanceMinor: 15000,
      monzoTotalBalanceMinor: 15000,
      appRows: [{ ...mirror, amountMinor: 4000 }],
      monzoTxns: [withdrawal],
    });
    expect(r.amountMismatches).toHaveLength(1);
    expect(r.reconciles).toBe(true);
  });
});
