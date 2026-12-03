'use server';

import { redirect } from 'next/navigation';
import { and, eq, gte, ne } from 'drizzle-orm';
import { z } from 'zod';
import { requireUserId } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import {
  financialAccounts,
  transactions,
  users,
  type PaydayBucketKey,
  type PaydayState,
} from '@/lib/db/schema';
import { applyBalanceEffect } from '@/lib/transactions/balance';
import { getPaydaySplit } from '@/lib/budget/queries';
import {
  maxBucketAmount,
  type AdjustableBucket,
} from '@/lib/budget/payday';
import {
  adoptPaydayForUser,
  dismissPaydayCandidateForUser,
  emptyPaydayState,
  markBucketTransferredForUser,
  reverseCurrentPayday,
  reverseTxn,
  undoBucketTransferForUser,
} from '@/lib/budget/payday-mutations';
import { formatGbp } from '@/lib/format';
import { shiftYmd, todayYmd } from '@/lib/date';
import { getUserTimezone } from '@/lib/user/timezone';
import { revalidateMoney } from '@/lib/revalidate';
import { money, parse, uuid } from '@/lib/validation';

const TRANSFERABLE: PaydayBucketKey[] = [
  'debt',
  'tax',
  'invest',
  'give',
  'self_invest',
  'reimbursement',
  'set_aside',
  'play',
];
const ADJUSTABLE: AdjustableBucket[] = ['debt', 'tax', 'invest', 'give', 'self_invest'];

/** How far back the duplicate-pay guard looks. Pay never arrives in the future. */
const DUPLICATE_PAY_WINDOW_DAYS = 7;

const RecordInput = z.object({
  amount: money('2500.00'),
  accountId: z.string().uuid('Pick the account your pay landed in'),
});

export async function recordPayday(formData: FormData) {
  const userId = await requireUserId();
  const { amount, accountId } = parse(RecordInput, {
    amount: formData.get('amount'),
    accountId: formData.get('accountId'),
  });
  // Set only by "New amount", which means "this payday was wrong, replace it".
  // Absent on a first log or after Clear, where there is nothing to undo.
  const replaceCurrent = formData.get('replaceCurrent') === '1';
  // The day this lands on is the user's, not UTC's. Logging pay at 8am in
  // Tokyo dated the income row to the day before.
  const today = todayYmd(await getUserTimezone(userId));

  await db.transaction(async (tx) => {
    const [acct] = await tx
      .select({ id: financialAccounts.id })
      .from(financialAccounts)
      .where(and(eq(financialAccounts.id, accountId), eq(financialAccounts.userId, userId)))
      .limit(1);
    if (!acct) throw new Error('Account not found.');

    const [current] = await tx
      .select({ paydayState: users.paydayState })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    // Since bank sync, the pay usually lands in the app on its own. Creating a
    // second income row for the same money would double the account balance and
    // silently overstate it by a full salary, so refuse and point at the row
    // that's already there. Excludes the row this payday already owns, which is
    // about to be reversed below (re-logging the same amount is legitimate).
    const ownedIncomeId = current?.paydayState?.incomeTxnId ?? null;
    const [duplicate] = await tx
      .select({
        id: transactions.id,
        date: transactions.date,
        payee: transactions.payee,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.type, 'income'),
          eq(transactions.accountId, accountId),
          eq(transactions.amountMinor, amount),
          gte(transactions.date, shiftYmd(today, -DUPLICATE_PAY_WINDOW_DAYS)),
          ownedIncomeId ? ne(transactions.id, ownedIncomeId) : undefined,
        ),
      )
      .limit(1);
    if (duplicate) {
      throw new Error(
        `${formatGbp(amount)} already came in on ${duplicate.date}${
          duplicate.payee ? ` from ${duplicate.payee}` : ''
        }. Go back and tap "That was my pay" on it instead — logging it again would count the money twice.`,
      );
    }

    // Undo the payday on record ONLY when the user asked to replace it. Logging
    // a fresh payday must leave the previous cycle's income and bucket
    // transfers where they are — that money really moved, and auto-reversing it
    // once deleted a month's salary.
    if (replaceCurrent) {
      await reverseCurrentPayday(tx, userId, current?.paydayState ?? null);
    }

    // Record the pay as income into the chosen account.
    const [income] = await tx
      .insert(transactions)
      .values({
        userId,
        type: 'income',
        accountId,
        amountMinor: amount,
        date: today,
        note: 'Payday',
      })
      .returning({ id: transactions.id });
    await applyBalanceEffect(
      tx,
      { type: 'income', accountId, transferAccountId: null, amountMinor: amount },
      1,
    );

    const state: PaydayState = {
      incomeTxnId: income!.id,
      // This flow created the row, so it owns it and reversal deletes it.
      incomeTxnAdopted: false,
      overrides: {},
      transfers: {},
    };
    await tx
      .update(users)
      .set({
        lastPaydayAmountMinor: amount,
        lastPaydayAt: new Date(),
        mainAccountId: accountId,
        paydayState: state,
      })
      .where(eq(users.id, userId));
  });

  revalidateMoney();
  redirect('/budget/payday');
}

/**
 * Start a new pay cycle from an income transaction that already exists.
 *
 * This is the normal path now that the bank sync records the money arriving by
 * itself. It writes **no** transaction and applies **no** balance effect — the
 * money is already in the balance — it only anchors the cycle to that row.
 *
 * The cycle start comes from the transaction's own date rather than the moment
 * the button was tapped, so the Play window matches when the money actually
 * landed even if the pay is confirmed days later.
 */
export async function adoptPaydayFromTransaction(txnId: string) {
  const userId = await requireUserId();
  parse(uuid('Invalid transaction.'), txnId);

  await adoptPaydayForUser(userId, txnId);

  revalidateMoney();
  redirect('/budget/payday');
}

/**
 * Mark an income as *not* the user's pay so the prompt stops offering it (a
 * refund, someone paying you back). Touches no money and no transaction — it
 * only records the answer, and only for the current cycle, since `paydayState`
 * is replaced wholesale the next time a payday is logged.
 */
export async function dismissPaydayCandidate(txnId: string) {
  const userId = await requireUserId();
  parse(uuid('Invalid transaction.'), txnId);

  await dismissPaydayCandidateForUser(userId, txnId);

  revalidateMoney();
}

export async function clearLastPayday() {
  const userId = await requireUserId();

  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ paydayState: users.paydayState })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    await reverseCurrentPayday(tx, userId, current?.paydayState ?? null);
    await tx
      .update(users)
      .set({ lastPaydayAmountMinor: null, lastPaydayAt: null, paydayState: null })
      .where(eq(users.id, userId));
  });

  revalidateMoney();
  redirect('/budget/payday?new=1');
}

/**
 * Mark a bucket transferred (records a transfer from the main account to the
 * bucket's destination pot) or undo it (deletes that transfer). Pass
 * `accountId` the first time to map the bucket to its pot — remembered after.
 */
export async function toggleBucketTransferred(
  bucket: PaydayBucketKey,
  accountId?: string,
) {
  const userId = await requireUserId();
  if (!TRANSFERABLE.includes(bucket)) throw new Error('Unknown bucket');

  const split = await getPaydaySplit(userId);
  if (split.paydayState?.transfers?.[bucket]) {
    await undoBucketTransferForUser(userId, bucket);
  } else {
    await markBucketTransferredForUser(userId, bucket, accountId);
  }

  revalidateMoney();
}

/**
 * Override a bucket's amount. Play money absorbs the difference. Raising a
 * bucket beyond what Play can give is blocked. Not allowed once the bucket has
 * been transferred — undo the transfer first.
 */
export async function setBucketAmount(bucket: AdjustableBucket, amountMinor: number) {
  const userId = await requireUserId();
  if (!ADJUSTABLE.includes(bucket)) throw new Error('Unknown bucket');
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new Error('Enter a valid amount');
  }

  const split = await getPaydaySplit(userId);
  if (!split.hasPay) throw new Error('Log your pay first.');
  if (split.paydayState?.transfers?.[bucket]) {
    throw new Error('Undo the transfer before changing this amount.');
  }
  // Changing any bucket shifts Play (the residual); if Play is already
  // transferred its recorded amount would go stale, so block.
  if (split.paydayState?.transfers?.play) {
    throw new Error('Undo the Play money transfer before changing amounts.');
  }

  const ceiling = maxBucketAmount(split.resolved, bucket);
  if (amountMinor > ceiling) {
    throw new Error(
      `You've only ${formatGbp(split.resolved.playMinor)} left to allocate — lower another bucket first.`,
    );
  }

  await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select({ paydayState: users.paydayState })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const state: PaydayState = fresh?.paydayState ?? emptyPaydayState();
    state.overrides = { ...state.overrides, [bucket]: amountMinor };
    await tx.update(users).set({ paydayState: state }).where(eq(users.id, userId));
  });

  revalidateMoney();
}

/** Clear a manual override — bucket goes back to its calculated amount. */
export async function resetBucketAmount(bucket: AdjustableBucket) {
  const userId = await requireUserId();
  if (!ADJUSTABLE.includes(bucket)) throw new Error('Unknown bucket');

  await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select({ paydayState: users.paydayState })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!fresh?.paydayState) return;
    const state = fresh.paydayState;
    if (state.transfers?.[bucket]) {
      throw new Error('Undo the transfer before changing this amount.');
    }
    if (state.transfers?.play) {
      throw new Error('Undo the Play money transfer before changing amounts.');
    }
    const overrides = { ...state.overrides };
    delete overrides[bucket];
    await tx
      .update(users)
      .set({ paydayState: { ...state, overrides } })
      .where(eq(users.id, userId));
  });

  revalidateMoney();
}

/**
 * Set the part of this payday that was never income — an expense reimbursement
 * that landed inside the same deposit and is owed straight back out.
 *
 * Changing it moves the base every percentage is calculated from, so **every**
 * bucket amount changes with it. That is why any existing transfer blocks the
 * edit: a recorded transfer's amount was correct for the old base, and silently
 * re-basing underneath it would leave the money already moved disagreeing with
 * the figure on screen. Undo, re-set, re-transfer.
 */
export async function setReimbursement(amountMinor: number) {
  const userId = await requireUserId();
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new Error('Enter a valid amount');
  }

  const split = await getPaydaySplit(userId);
  if (!split.hasPay) throw new Error('Log your pay first.');
  if (amountMinor > split.payMinor) {
    throw new Error(
      `That's more than the ${formatGbp(split.payMinor)} that landed. Enter the part of it you're paying back.`,
    );
  }

  const transferred = Object.keys(split.paydayState?.transfers ?? {});
  if (transferred.length > 0) {
    throw new Error(
      'Undo your transfers first — every split amount is calculated from this.',
    );
  }

  await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select({ paydayState: users.paydayState })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const state: PaydayState = fresh?.paydayState ?? emptyPaydayState();
    await tx
      .update(users)
      .set({ paydayState: { ...state, reimbursementMinor: amountMinor } })
      .where(eq(users.id, userId));
  });

  revalidateMoney();
}

const TopUpInput = z.object({
  accountId: uuid(),
  amount: money('50.00'),
});

/**
 * Move money in from another account to top up Play money for the current
 * payday. Records a real transfer (source account -> main account) and adds
 * the same amount straight onto the Play total — the user still has to make
 * the matching real-world transfer themselves.
 */
export async function addPlayTopUp(formData: FormData) {
  const userId = await requireUserId();
  const { accountId, amount } = parse(TopUpInput, {
    accountId: formData.get('accountId'),
    amount: formData.get('amount'),
  });
  const today = todayYmd(await getUserTimezone(userId));

  await db.transaction(async (tx) => {
    const [user] = await tx
      .select({ mainAccountId: users.mainAccountId, paydayState: users.paydayState })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const mainAccountId = user?.mainAccountId;
    if (!mainAccountId) throw new Error('Log your pay first.');
    if (accountId === mainAccountId) {
      throw new Error('Pick a different account to move the top-up from.');
    }

    const [srcAcct] = await tx
      .select({ id: financialAccounts.id })
      .from(financialAccounts)
      .where(and(eq(financialAccounts.id, accountId), eq(financialAccounts.userId, userId)))
      .limit(1);
    if (!srcAcct) throw new Error('Account not found.');

    const [txn] = await tx
      .insert(transactions)
      .values({
        userId,
        type: 'transfer',
        accountId,
        transferAccountId: mainAccountId,
        amountMinor: amount,
        date: today,
        note: 'Play money top-up',
      })
      .returning({ id: transactions.id });
    await applyBalanceEffect(
      tx,
      { type: 'transfer', accountId, transferAccountId: mainAccountId, amountMinor: amount },
      1,
    );

    const state: PaydayState = user?.paydayState ?? emptyPaydayState();
    state.playTopUps = [
      ...(state.playTopUps ?? []),
      { txnId: txn!.id, accountId, amountMinor: amount },
    ];
    await tx.update(users).set({ paydayState: state }).where(eq(users.id, userId));
  });

  revalidateMoney();
}

/** Undo a single Play top-up — reverses its transfer and removes it from the tally. */
export async function removePlayTopUp(txnId: string) {
  const userId = await requireUserId();

  await db.transaction(async (tx) => {
    const [user] = await tx
      .select({ paydayState: users.paydayState })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const state = user?.paydayState;
    if (!state?.playTopUps?.some((t) => t.txnId === txnId)) return;

    await reverseTxn(tx, userId, txnId);
    await tx
      .update(users)
      .set({ paydayState: { ...state, playTopUps: state.playTopUps.filter((t) => t.txnId !== txnId) } })
      .where(eq(users.id, userId));
  });

  revalidateMoney();
}
