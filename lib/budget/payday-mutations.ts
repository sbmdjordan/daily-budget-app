/**
 * Payday writes that take an explicit `userId`.
 *
 * Split out of the server actions so the reversal rules can be verified against
 * a real database without a signed-in session (local auth is blocked by the
 * Resend sandbox). The actions in
 * `app/(app)/budget/payday/actions.ts` are thin wrappers: authenticate, call
 * one of these, revalidate.
 *
 * Every function here is user-scoped by argument. Callers must pass a userId
 * that came from `requireUserId()`, never from client input.
 */
import { and, desc, eq, gte, isNotNull, isNull, notInArray } from 'drizzle-orm';
import { db, type Tx } from '@/lib/db/client';
import {
  financialAccounts,
  transactions,
  users,
  type PaydayBucketKey,
  type PaydayState,
} from '@/lib/db/schema';
import { applyBalanceEffect } from '@/lib/transactions/balance';
import { archiveTransaction } from '@/lib/transactions/soft-delete';
import { getPaydaySplit } from '@/lib/budget/queries';
import { bucketAmountOf } from '@/lib/budget/payday';
import { BUCKET_LABEL } from '@/lib/budget/buckets';
import { shiftYmd, todayYmd, toYmd, ymdToInstantIn } from '@/lib/date';
import { getUserTimezone } from '@/lib/user/timezone';

/**
 * Is the payday being logged a correction to the one already on record, or the
 * start of a new cycle?
 *
 * This distinction is the whole reason `reverseCurrentPayday` exists. Undoing
 * makes sense when you're **replacing** a payday you just logged wrong. Applied
 * to the *previous month's* payday it is destructive: that cycle's income and
 * bucket transfers are real money that already moved, and deleting them takes a
 * full salary out of the account balances.
 *
 * Getting this wrong once deleted a real income row, so reversal is opt-in
 * per call rather than automatic.
 *
 * `newCycleYmd` is a transaction's stored date — a calendar day in the user's
 * own zone — so `lastPaydayAt` has to be read in that same zone. Comparing it
 * in UTC would call two different days the same cycle, and reversal deletes.
 */
export function isSameCycle(
  lastPaydayAt: Date | null,
  newCycleYmd: string,
  timeZone: string,
): boolean {
  if (!lastPaydayAt) return false;
  return toYmd(lastPaydayAt, timeZone) === newCycleYmd;
}

export const emptyPaydayState = (): PaydayState => ({
  incomeTxnId: null,
  overrides: {},
  transfers: {},
});

/** Delete a payday-generated transaction and reverse its balance effect. */
export async function reverseTxn(tx: Tx, userId: string, txnId: string | null | undefined) {
  if (!txnId) return;
  const [row] = await tx
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, txnId), eq(transactions.userId, userId)))
    .limit(1);
  if (!row) return;
  await applyBalanceEffect(tx, row, -1);
  await archiveTransaction(tx, userId, row, 'payday');
}

/**
 * Undo one bucket transfer.
 *
 * A transfer this flow inserted is deleted. A transfer that carries a Monzo
 * `externalId` is a real bank payment — either a synced spend that "Mark paid"
 * turned into this transfer, or this flow's own row that sync later matched to
 * the payment — so it is turned back into the spend Monzo recorded, never
 * deleted. Deleting it would put money back in the account that really left,
 * and archiving its `externalId` would stop sync ever importing it again.
 *
 * Balance effects: delete → main +amount, destination −amount. Turn back into a
 * spend → destination −amount only (main is unchanged: the money did leave).
 */
export async function releasePaydayTransfer(
  tx: Tx,
  userId: string,
  txnId: string | null | undefined,
) {
  if (!txnId) return;
  const [row] = await tx
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, txnId), eq(transactions.userId, userId)))
    .limit(1);
  if (!row) return;
  if (!row.externalId || row.type !== 'transfer') {
    await reverseTxn(tx, userId, txnId);
    return;
  }
  await applyBalanceEffect(tx, row, -1);
  const spend = {
    type: 'spend' as const,
    accountId: row.accountId,
    transferAccountId: null,
    amountMinor: row.amountMinor,
  };
  await tx
    .update(transactions)
    .set({ ...spend, categoryId: null, note: null, needsReview: true, humanReviewed: false })
    .where(eq(transactions.id, row.id));
  await applyBalanceEffect(tx, spend, 1);
}

/**
 * Record that a bucket's money has gone to its pot.
 *
 * Money sent from the main account to an account **outside** Monzo (a tax
 * account, another bank) comes back through sync as an ordinary spend. If that
 * spend is already here, recording a fresh transfer as well takes the money off
 * the main account twice. So an uncategorised, unreviewed synced spend of exactly this
 * amount, from the main account, in this pay cycle and the last week, is turned
 * into the transfer instead of a new row being added. Money moved to a Monzo pot never syncs, so pots always take
 * the insert path. The reverse order (marked first, synced after) is handled in
 * sync — see `linkSyncedSpendToPaydayTransfer`.
 *
 * Balance effects: insert → main −amount, destination +amount. Adopt → the
 * spend's main −amount is already applied, so it is reversed and the transfer
 * applied: net destination +amount, main unchanged.
 */
export async function markBucketTransferredForUser(
  userId: string,
  bucket: PaydayBucketKey,
  accountId?: string,
): Promise<{ adoptedSyncedPayment: boolean }> {
  const split = await getPaydaySplit(userId);
  if (!split.hasPay) throw new Error('Log your pay first.');
  if (!split.mainAccountId) {
    throw new Error("Re-log your pay (tap 'New amount') to set which account it landed in.");
  }
  const timeZone = await getUserTimezone(userId);
  const today = todayYmd(timeZone);

  return db.transaction(async (tx) => {
    const [fresh] = await tx
      .select({
        paydayState: users.paydayState,
        bucketAccounts: users.bucketAccounts,
        mainAccountId: users.mainAccountId,
        lastPaydayAt: users.lastPaydayAt,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const state: PaydayState = fresh?.paydayState ?? emptyPaydayState();
    const mapping = { ...(fresh?.bucketAccounts ?? {}) };
    const mainAccountId = fresh?.mainAccountId;
    if (!mainAccountId) throw new Error('Main account not set.');
    if (state.transfers[bucket]) throw new Error('Already marked as transferred.');

    const dest = accountId ?? mapping[bucket];
    if (!dest) throw new Error('PICK_ACCOUNT');
    if (dest === mainAccountId) {
      throw new Error("That's your main account — pick the pot you moved the money to.");
    }
    const [destAcct] = await tx
      .select({ id: financialAccounts.id })
      .from(financialAccounts)
      .where(and(eq(financialAccounts.id, dest), eq(financialAccounts.userId, userId)))
      .limit(1);
    if (!destAcct) throw new Error('Destination account not found.');

    // The reimbursement is not part of the percentage split, so its amount comes
    // from the payday state rather than from a resolved bucket.
    const amount =
      bucket === 'play'
        ? split.resolved.playMinor
        : bucket === 'reimbursement'
          ? split.reimbursementMinor
          : bucket === 'set_aside'
            ? split.setAsideMinor
            : bucketAmountOf(split.resolved, bucket);
    if (amount <= 0) throw new Error('Nothing to transfer for this bucket.');

    const note = `${BUCKET_LABEL[bucket]} — payday`;
    const cycleStart = fresh?.lastPaydayAt ? toYmd(fresh.lastPaydayAt, timeZone) : today;
    // The payment is made just before it is marked; a week is generous.
    const recent = shiftYmd(today, -7);
    const [synced] = await tx
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.accountId, mainAccountId),
          eq(transactions.type, 'spend'),
          eq(transactions.source, 'monzo'),
          eq(transactions.amountMinor, amount),
          eq(transactions.humanReviewed, false),
          // A purchase the app recognised gets a category; a payment to your own
          // account doesn't. Keeps a coincidental same-amount purchase out.
          isNull(transactions.categoryId),
          isNull(transactions.coverTransferId),
          isNull(transactions.coveredFromAccountId),
          gte(transactions.date, cycleStart > recent ? cycleStart : recent),
        ),
      )
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(1);

    // Money moved into a Monzo pot comes back through sync as a transfer of its
    // own (`lib/monzo/pots.ts`). If that is already here, recording another
    // takes the money off the main account twice, so claim it instead. Only one
    // not already claimed by another bucket of this payday.
    const claimed = Object.values(state.transfers).filter((id): id is string => Boolean(id));
    const [syncedTransfer] = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.type, 'transfer'),
          eq(transactions.source, 'monzo'),
          eq(transactions.accountId, mainAccountId),
          eq(transactions.transferAccountId, dest),
          eq(transactions.amountMinor, amount),
          isNotNull(transactions.externalId),
          gte(transactions.date, cycleStart > recent ? cycleStart : recent),
          claimed.length > 0 ? notInArray(transactions.id, claimed) : undefined,
        ),
      )
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(1);

    let txnId: string;
    const transfer = {
      type: 'transfer' as const,
      accountId: mainAccountId,
      transferAccountId: dest,
      amountMinor: amount,
    };
    if (syncedTransfer) {
      // The transfer already moved both balances.
      txnId = syncedTransfer.id;
    } else if (synced) {
      await applyBalanceEffect(tx, synced, -1);
      await tx
        .update(transactions)
        .set({ ...transfer, categoryId: null, note, needsReview: false })
        .where(eq(transactions.id, synced.id));
      txnId = synced.id;
    } else {
      const [txn] = await tx
        .insert(transactions)
        .values({ userId, ...transfer, date: today, note })
        .returning({ id: transactions.id });
      txnId = txn!.id;
    }
    if (!syncedTransfer) await applyBalanceEffect(tx, transfer, 1);

    state.transfers[bucket] = txnId;
    if (accountId) mapping[bucket] = accountId;
    await tx
      .update(users)
      .set({ paydayState: state, bucketAccounts: mapping })
      .where(eq(users.id, userId));
    return { adoptedSyncedPayment: Boolean(synced || syncedTransfer) };
  });
}

/** Undo "Mark transferred" for one bucket. See `releasePaydayTransfer`. */
export async function undoBucketTransferForUser(
  userId: string,
  bucket: PaydayBucketKey,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select({ paydayState: users.paydayState })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const state = fresh?.paydayState;
    if (!state?.transfers[bucket]) return;
    await releasePaydayTransfer(tx, userId, state.transfers[bucket]);
    delete state.transfers[bucket];
    await tx.update(users).set({ paydayState: state }).where(eq(users.id, userId));
  });
}

/**
 * Reverse the income + every bucket transfer + Play top-up for the current payday.
 *
 * Top-ups are always this flow's own rows, so they're deleted. Bucket transfers
 * go through `releasePaydayTransfer`, which deletes only the ones this flow
 * inserted and turns a bank-backed one back into its spend.
 * The income row is only deleted when the flow **created** it. An *adopted* row
 * came from bank sync (or the user's own hand-entry) and merely got pointed at,
 * so it is left completely alone — deleting it would destroy a real bank
 * transaction and pull a full salary back out of the account balance with it.
 */
export async function reverseCurrentPayday(
  tx: Tx,
  userId: string,
  state: PaydayState | null,
) {
  if (!state) return;
  for (const topUp of state.playTopUps ?? []) {
    await reverseTxn(tx, userId, topUp.txnId);
  }
  for (const txnId of Object.values(state.transfers)) {
    await releasePaydayTransfer(tx, userId, txnId);
  }
  if (!state.incomeTxnAdopted) {
    await reverseTxn(tx, userId, state.incomeTxnId);
  }
}

/**
 * Start a new pay cycle from an income transaction that already exists.
 *
 * Writes **no** transaction and applies **no** balance effect — the money is
 * already counted — it only anchors the cycle to that row. The cycle start
 * comes from the transaction's own date rather than the moment it was
 * confirmed, so the Play window matches when the money actually landed.
 */
export async function adoptPaydayForUser(userId: string, txnId: string): Promise<void> {
  const timeZone = await getUserTimezone(userId);

  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: transactions.id,
        type: transactions.type,
        accountId: transactions.accountId,
        amountMinor: transactions.amountMinor,
        date: transactions.date,
      })
      .from(transactions)
      .where(and(eq(transactions.id, txnId), eq(transactions.userId, userId)))
      .limit(1);
    if (!row) throw new Error('Transaction not found.');
    if (row.type !== 'income') {
      throw new Error('Only an income transaction can start a pay cycle.');
    }

    const [current] = await tx
      .select({ paydayState: users.paydayState, lastPaydayAt: users.lastPaydayAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const currentState = current?.paydayState ?? null;

    // Adopting a row this flow created would delete it in the reversal below and
    // then anchor the cycle to a transaction that no longer exists.
    if (currentState?.incomeTxnId === txnId && !currentState.incomeTxnAdopted) {
      throw new Error('This payday already recorded that transaction.');
    }

    // Only undo the payday on record when this *is* that payday — i.e. picking a
    // different transaction for the same day. Confirming a new month's pay must
    // leave the previous cycle's income and bucket transfers exactly where they
    // are: that money really moved, and this used to delete it.
    if (isSameCycle(current?.lastPaydayAt ?? null, row.date, timeZone)) {
      await reverseCurrentPayday(tx, userId, currentState);
    }

    const state: PaydayState = {
      incomeTxnId: row.id,
      // Points at a row this flow did not create — reversal must not delete it.
      incomeTxnAdopted: true,
      overrides: {},
      transfers: {},
    };
    await tx
      .update(users)
      .set({
        lastPaydayAmountMinor: row.amountMinor,
        // Midday in the user's zone on the row's own date, so reading the
        // cycle start back gives that same date. UTC midnight would read as
        // the previous day for anyone behind UTC.
        lastPaydayAt: ymdToInstantIn(row.date, timeZone),
        mainAccountId: row.accountId,
        paydayState: state,
      })
      .where(eq(users.id, userId));
  });
}

/**
 * Mark an income as *not* the user's pay so the prompt stops offering it (a
 * refund, someone paying you back). Touches no money and no transaction — it
 * only records the answer, and only for the current cycle, since `paydayState`
 * is replaced wholesale the next time a payday is logged.
 */
export async function dismissPaydayCandidateForUser(
  userId: string,
  txnId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ paydayState: users.paydayState })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const state: PaydayState = current?.paydayState ?? emptyPaydayState();
    const dismissed = state.dismissedIncomeTxnIds ?? [];
    if (dismissed.includes(txnId)) return;
    await tx
      .update(users)
      .set({ paydayState: { ...state, dismissedIncomeTxnIds: [...dismissed, txnId] } })
      .where(eq(users.id, userId));
  });
}
