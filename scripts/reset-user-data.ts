/**
 * Reset a user's app data (financial accounts, categories, transactions, budgets)
 * while preserving their auth state. Useful for re-running onboarding during dev.
 *
 * ⚠️  DESTRUCTIVE. Hits whatever DATABASE_URL in .env.local points at. Until a
 * separate Neon DEV branch exists and .env.local points at it, that URL is
 * PRODUCTION — this wipes a real user's real budget with no undo.
 *
 * Gated behind ALLOW_PROD_WRITE=1 so it cannot run by reflex.
 *
 * Usage:
 *   ALLOW_PROD_WRITE=1 node --experimental-strip-types --no-warnings scripts/reset-user-data.ts <email>
 */
import { config } from 'dotenv';
import postgres from 'postgres';

config({ path: '.env.local' });

const email = process.argv[2];
if (!email) {
  console.error('Usage: ALLOW_PROD_WRITE=1 reset-user-data.ts <email>');
  process.exit(1);
}

if (process.env.ALLOW_PROD_WRITE !== '1') {
  let host = '(unparseable DATABASE_URL)';
  try {
    host = new URL(process.env.DATABASE_URL ?? '').host;
  } catch {
    /* keep fallback */
  }
  console.error(`
⛔  Refusing to wipe user data.

This deletes ALL accounts / categories / transactions / budgets for
"${email}" on the database at: ${host}

If .env.local is not pointed at a dedicated DEV branch, that is the LIVE
database your family is using. There is no undo without a backup.

If you are certain, re-run with:
  ALLOW_PROD_WRITE=1 node --experimental-strip-types --no-warnings scripts/reset-user-data.ts ${email}
`);
  process.exit(1);
}

const sql = postgres(process.env.DATABASE_URL!, { prepare: false });

const [user] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${email}`;
if (!user) {
  console.error(`No user with email ${email}`);
  await sql.end();
  process.exit(1);
}

console.log(`Resetting app data for ${email} (${user.id})...`);

// Delete in FK-safe order. Cascade on user delete would handle this, but we
// want to keep the user row + auth state intact.
const r1 = await sql`DELETE FROM transactions WHERE user_id = ${user.id}`;
const r2 = await sql`DELETE FROM budget_overrides WHERE user_id = ${user.id}`;
const r3 = await sql`DELETE FROM categories WHERE user_id = ${user.id}`;
const r4 = await sql`DELETE FROM category_groups WHERE user_id = ${user.id}`;
const r5 = await sql`DELETE FROM financial_accounts WHERE user_id = ${user.id}`;

console.log(`Deleted:
  transactions       ${r1.count}
  budget_overrides   ${r2.count}
  categories         ${r3.count}
  category_groups    ${r4.count}
  financial_accounts ${r5.count}`);

await sql.end();
