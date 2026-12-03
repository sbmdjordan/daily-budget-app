/**
 * Vitest config for DB-backed verification scripts (scripts/*.db-check.ts).
 *
 * Kept separate from vitest.config.ts on purpose: `npm test` must stay pure
 * unit tests with no database, so these are opt-in only:
 *
 *   npx vitest run --config scripts/vitest.db-check.config.ts
 *
 * They run against whatever `.env.local` points at, and each script refuses to
 * start unless that's the Neon dev branch.
 */
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

export default defineConfig({
  resolve: { alias: { '@': root } },
  test: {
    globals: false,
    environment: 'node',
    include: ['scripts/**/*.db-check.ts'],
    testTimeout: 30_000,
  },
});
