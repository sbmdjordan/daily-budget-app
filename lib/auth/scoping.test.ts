/**
 * Cross-tenant safety tripwire.
 *
 * Convention: every data-mutating server action lives in an `actions.ts`
 * file and MUST authenticate + scope to the signed-in user via
 * `requireUserId()`. A future refactor that drops that call is the classic
 * way one user's change leaks into / wipes another user's data.
 *
 * This is a static guard, not proof of correct scoping — it catches the
 * whole "un-scoped action" regression class cheaply. Real per-query
 * isolation testing needs the dedicated DEV database.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function findActionFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next' || entry === '.git') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      findActionFiles(full, acc);
    } else if (entry === 'actions.ts') {
      acc.push(full);
    }
  }
  return acc;
}

describe('server-action user scoping', () => {
  const files = [
    ...findActionFiles(join(ROOT, 'app')),
    ...findActionFiles(join(ROOT, 'lib')),
  ];

  it('finds the action files (sanity)', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files.map((f) => f.replace(ROOT, '').replace(/\\/g, '/')))(
    'every action in %s authenticates via requireUserId',
    (rel) => {
      const src = readFileSync(join(ROOT, rel), 'utf8');
      expect(
        src.includes('requireUserId'),
        `${rel} mutates data but never calls requireUserId() — this is how cross-user data loss happens. Scope every action to the signed-in user.`,
      ).toBe(true);
    },
  );
});
