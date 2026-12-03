import { config } from 'dotenv';
import postgres from 'postgres';

config({ path: '.env.local' });

const sql = postgres(process.env.DATABASE_URL!, { prepare: false });

const tables = await sql<{ table_name: string }[]>`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema = 'public' AND table_name NOT LIKE 'drizzle%'
  ORDER BY table_name
`;

console.log('Tables in DB:');
for (const t of tables) console.log(`  - ${t.table_name}`);

const enums = await sql<{ typname: string }[]>`
  SELECT typname FROM pg_type WHERE typcategory = 'E' ORDER BY typname
`;

console.log('Enums:');
for (const e of enums) console.log(`  - ${e.typname}`);

await sql.end();
