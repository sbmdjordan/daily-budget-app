import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Add it to .env.local.');
}

const client = postgres(process.env.DATABASE_URL, {
  prepare: false,
  max: 10,
});

export const db = drizzle(client, { schema, casing: 'snake_case' });
export { schema };

/**
 * The transaction handle passed to `db.transaction(async (tx) => …)`.
 *
 * Declared once here because any function that has to run *inside* someone
 * else's transaction takes one — and a money change that escapes its
 * transaction is the failure mode this app can least afford.
 */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
