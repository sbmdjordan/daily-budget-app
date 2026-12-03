import {
  pgTable,
  uuid,
  text,
  integer,
  timestamp,
  date,
  boolean,
  jsonb,
  pgEnum,
  uniqueIndex,
  index,
  primaryKey,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type { AdapterAccountType } from 'next-auth/adapters';

/** Paycheck buckets that can map to a destination account / be transferred. */
export type PaydayBucketKey =
  | 'debt'
  | 'tax'
  | 'invest'
  | 'give'
  | 'self_invest'
  | 'reimbursement'
  | 'set_aside'
  | 'play';

/**
 * Buckets whose amount the user can manually override (Play is the residual).
 *
 * `reimbursement` is excluded because its amount is not derived from a
 * percentage and then adjusted — it is typed in directly and stored on
 * `PaydayState.reimbursementMinor`, so an override would be a second place for
 * the same number to live. `set_aside` is excluded for the same reason: it is
 * pay minus `users.baselinePayMinor`, nothing to adjust.
 */
export type AdjustableBucketKey = Exclude<
  PaydayBucketKey,
  'play' | 'reimbursement' | 'set_aside'
>;

/**
 * Mutable state for the CURRENT payday only — reset whenever a new payday is
 * logged or cleared. The real money lives in `transactions`; this just lets us
 * find/reverse the payday-generated rows and remember manual overrides.
 */
export type PlayTopUp = {
  txnId: string;
  accountId: string;
  amountMinor: number;
};

export type PaydayState = {
  incomeTxnId: string | null;
  /**
   * True when `incomeTxnId` points at a row this flow did **not** create — an
   * income that arrived via bank sync (or was hand-entered first) and was then
   * *adopted* as this cycle's pay.
   *
   * Load-bearing for data safety: reversing a payday deletes the rows it owns,
   * so an adopted row must only be **unlinked**. Deleting it would destroy a
   * real bank transaction and pull a full salary back out of the account
   * balance. Absent/false means the flow created the row and owns it, which is
   * the pre-bank-sync behaviour and what every existing stored state means.
   */
  incomeTxnAdopted?: boolean;
  overrides: Partial<Record<AdjustableBucketKey, number>>;
  transfers: Partial<Record<PaydayBucketKey, string>>; // bucket → transaction id
  /**
   * The part of this payday that is **not income** — an expense reimbursement
   * that arrived inside the same deposit and is owed straight back out (for
   * example, to the credit card the expenses were paid on).
   *
   * Two things depend on it, and they are separate:
   *   1. It comes off the **split base**, because applying Invest/Give/Tax
   *      percentages to money that was never earned over-allocates every
   *      bucket against money that has to leave again.
   *   2. It is held out of **Play money** until `transfers.reimbursement` says
   *      it has actually been paid — otherwise it reads as spendable while it
   *      sits in the account waiting to go back out.
   *
   * Absent means zero, so every payday state written before this existed is
   * still correct. Cleared automatically each payday along with the rest of
   * this object, which is right: the figure differs every month.
   */
  reimbursementMinor?: number;
  /** Manual additions to Play money this payday, moved in from another account. */
  playTopUps?: PlayTopUp[];
  /**
   * Income rows the user has said are *not* their pay, so the "was this your
   * pay?" prompt stops offering them. Lives here rather than on `users` so it
   * clears itself the moment a new payday is logged — a dismissal is only ever
   * meaningful within the cycle it was made in.
   */
  dismissedIncomeTxnIds?: string[];
};

export const accountType = pgEnum('account_type', [
  'checking',
  'savings',
  'credit',
  'cash',
  'investment',
]);

export const txnType = pgEnum('txn_type', [
  'spend',
  'income',
  'transfer',
  'adjustment',
]);

export const txnSource = pgEnum('txn_source', ['manual', 'monzo']);

export const bankConnectionStatus = pgEnum('bank_connection_status', [
  'active',
  'needs_reauth',
]);

/**
 * Users — extended with Auth.js v5 required columns (name, image, emailVerified).
 * Magic-link auth: emailVerified is set when a user clicks the verification link.
 */
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  emailVerified: timestamp('email_verified', { mode: 'date', withTimezone: true }),
  name: text('name'),
  image: text('image'),
  currency: text('currency').notNull().default('GBP'),
  timezone: text('timezone').notNull().default('Europe/London'),
  investPercent: integer('invest_percent').notNull().default(10),
  givePercent: integer('give_percent').notNull().default(10),
  selfInvestPercent: integer('self_invest_percent').notNull().default(10),
  hasCcDebt: boolean('has_cc_debt').notNull().default(false),
  debtPercent: integer('debt_percent').notNull().default(20),
  selfEmployed: boolean('self_employed').notNull().default(false),
  taxPercent: integer('tax_percent').notNull().default(0),
  // Pay before a rise. Percentages are sized to this; anything above it is
  // "set aside". Null = off. Additive column, nothing reads it unless set.
  baselinePayMinor: integer('baseline_pay_minor'),
  lastPaydayAmountMinor: integer('last_payday_amount_minor'),
  lastPaydayAt: timestamp('last_payday_at', { withTimezone: true }),
  // Account the pay lands in / payday transfers move out from.
  // AnyPgColumn return annotation breaks the users↔financial_accounts type cycle.
  mainAccountId: uuid('main_account_id').references(
    (): AnyPgColumn => financialAccounts.id,
    { onDelete: 'set null' },
  ),
  // Persistent bucket → destination-account mapping (survives across paydays).
  bucketAccounts: jsonb('bucket_accounts').$type<Partial<Record<PaydayBucketKey, string>>>(),
  // Current payday's transient state (overrides + recorded transaction ids).
  paydayState: jsonb('payday_state').$type<PaydayState>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/* ─────────────────────────────────────────────────────────────────
 * Auth.js v5 tables — required by @auth/drizzle-adapter.
 * Prefixed `auth_` to avoid colliding with our domain tables.
 * We only use magic-link + JWT sessions, but the adapter still
 * requires all four table refs.
 * ──────────────────────────────────────────────────────────────── */

export const authAccounts = pgTable(
  'auth_accounts',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').$type<AdapterAccountType>().notNull(),
    provider: text('provider').notNull(),
    providerAccountId: text('provider_account_id').notNull(),
    refresh_token: text('refresh_token'),
    access_token: text('access_token'),
    expires_at: integer('expires_at'),
    token_type: text('token_type'),
    scope: text('scope'),
    id_token: text('id_token'),
    session_state: text('session_state'),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.provider, t.providerAccountId] }),
  }),
);

export const authSessions = pgTable('auth_sessions', {
  sessionToken: text('session_token').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expires: timestamp('expires', { mode: 'date', withTimezone: true }).notNull(),
});

export const verificationTokens = pgTable(
  'verification_tokens',
  {
    identifier: text('identifier').notNull(),
    token: text('token').notNull(),
    expires: timestamp('expires', { mode: 'date', withTimezone: true }).notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.identifier, t.token] }),
  }),
);

/* ─────────────────────────────────────────────────────────────────
 * Domain tables — financial accounts, categories, budgets, transactions.
 * `financial_accounts` (renamed from `accounts` to avoid Auth.js collision).
 * ──────────────────────────────────────────────────────────────── */

/**
 * One row per Monzo OAuth grant. Holds the tokens needed to keep syncing
 * without the user re-logging in — `refreshToken` is long-lived and mints a
 * fresh `accessToken` when it expires. `status` flips to `needs_reauth` if
 * Monzo ever rejects the refresh token (e.g. the user revoked access).
 */
export const bankConnections = pgTable(
  'bank_connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token').notNull(),
    refreshToken: text('refresh_token').notNull(),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }).notNull(),
    monzoUserId: text('monzo_user_id').notNull(),
    status: bankConnectionStatus('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userIdx: index('bank_connections_user_idx').on(t.userId),
  }),
);

export const financialAccounts = pgTable(
  'financial_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: accountType('type').notNull(),
    balanceMinor: integer('balance_minor').notNull().default(0),
    currency: text('currency').notNull().default('GBP'),
    gocardlessAccountId: text('gocardless_account_id'),
    archived: boolean('archived').notNull().default(false),
    excludeFromNetWorth: boolean('exclude_from_net_worth').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    // Bank sync (Monzo). `syncFromDate` is the cutoff set when linking — sync
    // never imports anything dated before it, so it can't double up with
    // transactions already entered by hand before the account was linked.
    bankConnectionId: uuid('bank_connection_id').references(() => bankConnections.id, {
      onDelete: 'set null',
    }),
    monzoAccountId: text('monzo_account_id'),
    // Id of the Monzo webhook registered for this account (transaction.created
    // push), so it can be torn down on unlink/disconnect. Null if registration
    // failed or hasn't happened — sync still works via cron/manual fallback.
    monzoWebhookId: text('monzo_webhook_id'),
    // Id of the Monzo Pot this app account mirrors (`pot_…`). Lets sync tell
    // which account a pot withdrawal came out of. Set automatically the first
    // time a pot name matches an account name; null = not a linked pot.
    monzoPotId: text('monzo_pot_id'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    syncFromDate: date('sync_from_date'),
    // Reconciliation bookkeeping (Monzo). `lastReconciledDriftMinor` is the last
    // measured gap between the app's running tally and Monzo's live balance
    // (appBalance − monzoBalance; 0 = in sync, null = never checked). Refreshed
    // after every sync so drift is flagged the moment it appears instead of
    // accumulating silently. Purely informational — never affects any math.
    lastReconciledDriftMinor: integer('last_reconciled_drift_minor'),
    lastReconciledAt: timestamp('last_reconciled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userIdx: index('financial_accounts_user_idx').on(t.userId),
  }),
);

export const categoryGroups = pgTable(
  'category_groups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => ({
    userIdx: index('category_groups_user_idx').on(t.userId),
  }),
);

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => categoryGroups.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    defaultAmountMinor: integer('default_amount_minor').notNull().default(0),
    archived: boolean('archived').notNull().default(false),
    hideFromBudget: boolean('hide_from_budget').notNull().default(false),
    // Shown on the Budget home by default. Unpinned categories tuck behind a
    // "Show all" toggle. Defaults true so existing users see no change until
    // they curate. Distinct from hideFromBudget (fully hidden, auto-managed).
    pinned: boolean('pinned').notNull().default(true),
    // Funded from the shared Play Money pool instead of its own envelope.
    // Spending in these draws down Play; they carry no monthly budget and
    // are excluded from "reserved expenses". (e.g. Other Food & Drink)
    fundedFromPlay: boolean('funded_from_play').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => ({
    userIdx: index('categories_user_idx').on(t.userId),
  }),
);

export const budgetOverrides = pgTable(
  'budget_overrides',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    month: date('month').notNull(),
    amountMinor: integer('amount_minor').notNull(),
  },
  (t) => ({
    uniq: uniqueIndex('budget_overrides_uniq').on(t.userId, t.categoryId, t.month),
    monthIdx: index('budget_overrides_month_idx').on(t.userId, t.month),
  }),
);

export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: txnType('type').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => financialAccounts.id, { onDelete: 'restrict' }),
    transferAccountId: uuid('transfer_account_id').references(() => financialAccounts.id, {
      onDelete: 'restrict',
    }),
    categoryId: uuid('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    amountMinor: integer('amount_minor').notNull(),
    date: date('date').notNull(),
    payee: text('payee'),
    note: text('note'),
    // Bank sync (Monzo). `externalId` is Monzo's own transaction id — the
    // dedup key so a repeat sync can't double-import the same transaction.
    // `source` distinguishes hand-entered rows from synced ones; `needsReview`
    // flags a synced row auto-categorization couldn't confidently resolve.
    source: txnSource('source').notNull().default('manual'),
    externalId: text('external_id'),
    needsReview: boolean('needs_review').notNull().default(false),
    // True once a human has saved this row via the edit form — distinct from
    // needsReview:false, which is also true for an unreviewed auto-categorized
    // guess. Lets suggestCategory train on reviewed Monzo rows without
    // treating an algorithm's own unconfirmed guess as evidence.
    humanReviewed: boolean('human_reviewed').notNull().default(false),
    // Plain-English description of who was paid, written by the review
    // pop-up's AI guesser for a bank-synced spend (e.g. "GS25 · convenience
    // store"), so a foreign-language payee is recognisable later. Display only.
    payeeHint: text('payee_hint'),
    // "Covered from" — a spend funded by moving money in from another account
    // (e.g. taking £49.99 out of a savings pot to pay for a subscription).
    // Set on the SPEND row: `coveredFromAccountId` is where the money came
    // from, `coverTransferId` is the paired transfer row the app records so
    // both account balances stay right. Covered spend is excluded from budget
    // draw-down (lib/budget/math.ts `budgetedSpend`) — the envelope was never
    // really used. Both are null for ordinary spending.
    //
    // `coverTransferId` is deliberately NOT a self-FK: the pair is only ever
    // written/torn down together inside one db.transaction in
    // lib/transactions/actions.ts, and a self-referencing constraint would
    // fight the delete ordering there. Every read tolerates a dangling id.
    coveredFromAccountId: uuid('covered_from_account_id').references(
      () => financialAccounts.id,
      { onDelete: 'restrict' },
    ),
    coverTransferId: uuid('cover_transfer_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userDateIdx: index('transactions_user_date_idx').on(t.userId, t.date),
    userCatIdx: index('transactions_user_cat_idx').on(t.userId, t.categoryId, t.date),
    externalIdUniq: uniqueIndex('transactions_account_external_id_uniq').on(
      t.accountId,
      t.externalId,
    ),
  }),
);

/**
 * One row per browser/device that has turned on review pop-ups. The three
 * strings are exactly what the browser's `PushSubscription.toJSON()` hands
 * over; `endpoint` is unique per device, so re-subscribing upserts.
 * Rows are deleted when the push service reports the device gone (404/410).
 */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    endpointUniq: uniqueIndex('push_subscriptions_endpoint_uniq').on(t.endpoint),
    userIdx: index('push_subscriptions_user_idx').on(t.userId),
  }),
);

/**
 * Every transaction the app has deleted, kept so nothing is ever truly gone.
 *
 * **Why an archive table and not a `deleted_at` flag on `transactions`.** A flag
 * would mean all ~19 places that read `transactions` have to remember to
 * exclude deleted rows, and a single miss silently feeds a deleted transaction
 * back into an account balance or the budget maths — the worst kind of bug in
 * this app, because it shows up as a slightly wrong number weeks later. Moving
 * the row out of the table instead makes every existing query correct without
 * being touched, and keeps it that way for queries nobody has written yet.
 *
 * The row is stored as `payload` jsonb rather than mirrored columns so that
 * adding a column to `transactions` can never break archiving or quietly drop
 * data on the way in. Restoring maps known columns explicitly — the payload
 * keeps everything regardless, which is the part that matters.
 */
export const deletedTransactions = pgTable(
  'deleted_transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The original `transactions.id`. Not an FK — that row is gone. */
    transactionId: uuid('transaction_id').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }).notNull().defaultNow(),
    /** What triggered it, for the restore list: 'manual' | 'payday' | 'cover'. */
    reason: text('reason').notNull().default('manual'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  },
  (t) => ({
    userDeletedIdx: index('deleted_transactions_user_idx').on(t.userId, t.deletedAt),
  }),
);

export type User = typeof users.$inferSelect;
export type AuthAccount = typeof authAccounts.$inferSelect;
export type AuthSession = typeof authSessions.$inferSelect;
export type VerificationToken = typeof verificationTokens.$inferSelect;
export type FinancialAccount = typeof financialAccounts.$inferSelect;
export type BankConnection = typeof bankConnections.$inferSelect;
export type CategoryGroup = typeof categoryGroups.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type BudgetOverride = typeof budgetOverrides.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
