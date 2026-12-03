/**
 * Guarded migration runner. Wraps `drizzle-kit migrate`.
 *
 * Why this exists: real users have real budget data. A migration that drops a
 * table/column or truncates is catastrophic and irreversible without a backup.
 * This refuses to apply any migration containing destructive SQL unless the
 * operator explicitly acknowledges it with ALLOW_DESTRUCTIVE_MIGRATION=1.
 *
 * Usage:
 *   npm run db:migrate                       # safe, additive migrations only
 *   ALLOW_DESTRUCTIVE_MIGRATION=1 npm run db:migrate   # deliberate, reviewed
 *
 * It does NOT replace the discipline (additive-only releases, review every
 * generated SQL, take a Neon snapshot first) — it's the last tripwire.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const DRIZZLE_DIR = join(process.cwd(), 'drizzle');

// Catastrophic, effectively-irreversible statements. ALTER TYPE / rename are
// intentionally NOT auto-blocked (too noisy) — they're covered by the
// rule that every generated SQL file is reviewed before it is applied.
const DESTRUCTIVE = [
  /\bDROP\s+TABLE\b/i,
  /\bDROP\s+COLUMN\b/i,
  /\bDROP\s+SCHEMA\b/i,
  /\bTRUNCATE\b/i,
  /\bDELETE\s+FROM\b/i,
];

const sqlFiles = readdirSync(DRIZZLE_DIR).filter((f) => f.endsWith('.sql'));
const offenders: { file: string; line: string }[] = [];

for (const file of sqlFiles) {
  const text = readFileSync(join(DRIZZLE_DIR, file), 'utf8');
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('--')) continue;
    if (DESTRUCTIVE.some((re) => re.test(line))) {
      offenders.push({ file, line });
    }
  }
}

if (offenders.length > 0 && process.env.ALLOW_DESTRUCTIVE_MIGRATION !== '1') {
  console.error('\n⛔  Refusing to migrate — destructive SQL found:\n');
  for (const o of offenders) console.error(`   ${o.file}: ${o.line}`);
  console.error(`
This migration can destroy real user data. Before proceeding:
  1. Confirm it is genuinely intended and there is no additive alternative.
  2. Take a Neon snapshot / verify the restore window.
  3. Re-run with:  ALLOW_DESTRUCTIVE_MIGRATION=1 npm run db:migrate
`);
  process.exit(1);
}

console.log('✓ migration safety scan passed — applying…\n');
const result = spawnSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['drizzle-kit', 'migrate'],
  { stdio: 'inherit', shell: process.platform === 'win32' },
);
process.exit(result.status ?? 1);
