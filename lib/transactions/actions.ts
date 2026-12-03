'use server';

import { redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { transactionsHref } from './filters';
import { archiveTransaction } from './soft-delete';
import { requireUserId } from '@/lib/auth/session';
import { db, type Tx } from '@/lib/db/client';
import { categories, financialAccounts, transactions } from '@/lib/db/schema';
import { revalidateMoney } from '@/lib/revalidate';
import { money, parse, uuid, ymd } from '@/lib/validation';
import { applyBalanceEffect } from './balance';

const amount = money('12.50');
const payee = z.string().trim().max(80).optional().or(z.literal(''));
const note = z.string().trim().max(200).optional().or(z.literal(''));

const Spend = z.object({
  type: z.literal('spend'),
  amount,
  accountId: uuid(),
  categoryId: uuid(),
  date: ymd(),
  payee,
  note,
  // "Covered from" — the account the money for this spend was moved in from.
  // Empty string = not covered (the form always posts the field).
  coveredFromAccountId: uuid().optional().or(z.literal('')),
});

const Income = z.object({
  type: z.literal('income'),
  amount,
  accountId: uuid(),
  date: ymd(),
  payee,
  note,
});

const Transfer = z.object({
  type: z.literal('transfer'),
  amount,
  accountId: uuid(),
  transferAccountId: uuid(),
  categoryId: uuid().optional().or(z.literal('')),
  date: ymd(),
  note,
});

const Input = z.discriminatedUnion('type', [Spend, Income, Transfer]);
type ParsedInput = z.infer<typeof Input>;

async function verifyOwnership(tx: Tx, userId: string, data: ParsedInput) {
  const fromAcct = await tx
    .select({ id: financialAccounts.id })
    .from(financialAccounts)
    .where(and(eq(financialAccounts.id, data.accountId), eq(financialAccounts.userId, userId)))
    .limit(1);
  if (fromAcct.length === 0) throw new Error('Account not found.');

  if (data.type === 'spend') {
    const cat = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.id, data.categoryId), eq(categories.userId, userId)))
      .limit(1);
    if (cat.length === 0) throw new Error('Category not found.');

    if (data.coveredFromAccountId) {
      if (data.coveredFromAccountId === data.accountId) {
        throw new Error(
          "That's the account the spend came out of — pick the account you moved the money in from.",
        );
      }
      const src = await tx
        .select({ id: financialAccounts.id })
        .from(financialAccounts)
        .where(
          and(
            eq(financialAccounts.id, data.coveredFromAccountId),
            eq(financialAccounts.userId, userId),
          ),
        )
        .limit(1);
      if (src.length === 0) throw new Error('Covering account not found.');
    }
  }

  if (data.type === 'transfer') {
    if (data.accountId === data.transferAccountId) {
      throw new Error('Source and destination accounts must differ.');
    }
    const toAcct = await tx
      .select({ id: financialAccounts.id })
      .from(financialAccounts)
      .where(
        and(eq(financialAccounts.id, data.transferAccountId), eq(financialAccounts.userId, userId)),
      )
      .limit(1);
    if (toAcct.length === 0) throw new Error('Destination account not found.');

    if (data.categoryId) {
      const cat = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(
          and(
            eq(categories.id, data.categoryId),
            eq(categories.userId, userId),
            eq(categories.hideFromBudget, true),
          ),
        )
        .limit(1);
      if (cat.length === 0) throw new Error('Tag not found.');
    }
  }
}

function txnValuesFromInput(userId: string, data: ParsedInput) {
  let categoryId: string | null = null;
  if (data.type === 'spend') categoryId = data.categoryId;
  else if (data.type === 'transfer') categoryId = data.categoryId ? data.categoryId : null;

  return {
    userId,
    type: data.type,
    accountId: data.accountId,
    transferAccountId: data.type === 'transfer' ? data.transferAccountId : null,
    categoryId,
    amountMinor: data.amount,
    date: data.date,
    payee: 'payee' in data && data.payee ? data.payee : null,
    note: data.note || null,
    coveredFromAccountId:
      data.type === 'spend' && data.coveredFromAccountId ? data.coveredFromAccountId : null,
  };
}

/**
 * Record the transfer that funds a "covered from" spend: the covering account
 * → the account the spend came out of, same amount and date. This is the real
 * money move the user already made by hand; recording it keeps both balances
 * right while `budgetedSpend` keeps the spend off the budget.
 */
async function createCoverTransfer(
  tx: Tx,
  userId: string,
  spend: {
    coveredFromAccountId: string;
    accountId: string;
    amountMinor: number;
    date: string;
    payee: string | null;
  },
): Promise<string> {
  const [row] = await tx
    .insert(transactions)
    .values({
      userId,
      type: 'transfer',
      accountId: spend.coveredFromAccountId,
      transferAccountId: spend.accountId,
      amountMinor: spend.amountMinor,
      date: spend.date,
      note: `Covers ${spend.payee ?? 'spend'}`.slice(0, 200),
    })
    .returning({ id: transactions.id });
  await applyBalanceEffect(
    tx,
    {
      type: 'transfer',
      accountId: spend.coveredFromAccountId,
      transferAccountId: spend.accountId,
      amountMinor: spend.amountMinor,
    },
    1,
  );
  return row!.id;
}

/**
 * Tear down a spend's paired cover transfer, reversing its balance effect.
 * Tolerates a dangling id — the user can delete the transfer straight from the
 * Transactions list, which leaves the pointer stale until the spend is next
 * saved.
 */
async function dropCoverTransfer(tx: Tx, userId: string, coverTransferId: string | null) {
  if (!coverTransferId) return;
  const [row] = await tx
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, coverTransferId), eq(transactions.userId, userId)))
    .limit(1);
  if (!row) return;
  await applyBalanceEffect(tx, row, -1);
  await archiveTransaction(tx, userId, row, 'cover');
}

function parseFormData(formData: FormData): ParsedInput {
  const obj: Record<string, string> = {};
  for (const [k, v] of formData.entries()) obj[k] = String(v);
  return parse(Input, obj);
}

export async function createTransaction(formData: FormData) {
  const userId = await requireUserId();
  const data = parseFormData(formData);

  await db.transaction(async (tx) => {
    await verifyOwnership(tx, userId, data);
    const values = txnValuesFromInput(userId, data);
    const [row] = await tx
      .insert(transactions)
      .values(values)
      .returning({ id: transactions.id });
    await applyBalanceEffect(tx, values, 1);

    if (values.coveredFromAccountId) {
      const coverTransferId = await createCoverTransfer(tx, userId, {
        coveredFromAccountId: values.coveredFromAccountId,
        accountId: values.accountId,
        amountMinor: values.amountMinor,
        date: values.date,
        payee: values.payee,
      });
      await tx
        .update(transactions)
        .set({ coverTransferId })
        .where(eq(transactions.id, row!.id));
    }
  });

  revalidateMoney();
  redirect('/budget');
}

const UpdateInput = z.object({ id: uuid() });

export async function updateTransaction(formData: FormData) {
  const userId = await requireUserId();
  const { id } = parse(UpdateInput, { id: formData.get('id') });
  const data = parseFormData(formData);

  await db.transaction(async (tx) => {
    const [old] = await tx
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
      .limit(1);
    if (!old) throw new Error('Transaction not found.');

    // A cover transfer's amount, accounts and date are dictated by the spend it
    // funds. Editing it here would silently break that pairing, so send the
    // user to the spend instead.
    const [coveredSpend] = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(eq(transactions.coverTransferId, id), eq(transactions.userId, userId)))
      .limit(1);
    if (coveredSpend) {
      throw new Error(
        "This transfer covers a spend — edit that spend instead and this will follow.",
      );
    }

    await verifyOwnership(tx, userId, data);

    // Reverse the old effect, and tear down the old cover transfer if there was
    // one. It's always rebuilt from scratch below rather than patched, so the
    // pair can't half-update.
    await applyBalanceEffect(tx, old, -1);
    await dropCoverTransfer(tx, userId, old.coverTransferId);

    // Update the row.
    const values = txnValuesFromInput(userId, data);
    await tx
      .update(transactions)
      .set({
        type: values.type,
        accountId: values.accountId,
        transferAccountId: values.transferAccountId,
        categoryId: values.categoryId,
        amountMinor: values.amountMinor,
        date: values.date,
        payee: values.payee,
        note: values.note,
        coveredFromAccountId: values.coveredFromAccountId,
        coverTransferId: null,
        needsReview: false,
        humanReviewed: true,
      })
      .where(eq(transactions.id, id));

    // Apply the new effect.
    await applyBalanceEffect(tx, values, 1);

    if (values.coveredFromAccountId) {
      const coverTransferId = await createCoverTransfer(tx, userId, {
        coveredFromAccountId: values.coveredFromAccountId,
        accountId: values.accountId,
        amountMinor: values.amountMinor,
        date: values.date,
        payee: values.payee,
      });
      await tx.update(transactions).set({ coverTransferId }).where(eq(transactions.id, id));
    }
  });

  revalidateMoney();
  // Back to the list you came from, not always "All" — clearing the "Needs
  // review" queue means five round trips otherwise.
  redirect(transactionsHref(formData.get('returnFilter'), formData.get('returnCategory')));
}

const DeleteInput = z.object({ id: uuid() });

export async function deleteTransaction(formData: FormData) {
  const userId = await requireUserId();
  const { id } = parse(DeleteInput, { id: formData.get('id') });

  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
      .limit(1);
    if (!row) throw new Error('Transaction not found');

    await applyBalanceEffect(tx, row, -1);
    // Deleting a covered spend takes its cover transfer with it.
    await dropCoverTransfer(tx, userId, row.coverTransferId);
    // Deleting a cover transfer on its own ("I didn't actually move that
    // money") un-covers the spend, so it starts counting against the budget
    // again rather than leaving a spend covered by nothing.
    await tx
      .update(transactions)
      .set({ coveredFromAccountId: null, coverTransferId: null })
      .where(and(eq(transactions.coverTransferId, row.id), eq(transactions.userId, userId)));

    await archiveTransaction(tx, userId, row, 'manual');
  });

  revalidateMoney();
  redirect(transactionsHref(formData.get('returnFilter'), formData.get('returnCategory')));
}
