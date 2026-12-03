import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Matches the `@/*` path alias in tsconfig.json, so tests can import modules
  // that use it (lib/budget/queries.ts and friends). The default `include`
  // below still only picks up pure unit tests — nothing here needs a database.
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, ''),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: ['lib/**/*.test.ts', 'lib/**/*.test.tsx'],
  },
});
