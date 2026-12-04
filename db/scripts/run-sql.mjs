import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbRoot = path.resolve(__dirname, '..');

const orderedFolders = ['migrations', 'triggers', 'functions', 'views', 'policies'];

async function main() {
  const connectionString =
    process.env.DATABASE_URL ||
    'postgresql://postgres:postgres_dev_password@localhost:5432/rental_ecommerce';

  const pool = new pg.Pool({ connectionString });
  const client = await pool.connect();

  try {
    for (const folder of orderedFolders) {
      const dir = path.join(dbRoot, folder);
      if (!fs.existsSync(dir)) continue;
      const files = fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.sql'))
        .sort();

      for (const file of files) {
        const fullPath = path.join(dir, file);
        const sql = fs.readFileSync(fullPath, 'utf8');
        console.log(`[db:migrate] Running ${folder}/${file}...`);
        await client.query(sql);
      }
    }
    console.log('[db:migrate] All SQL migrations, triggers, functions, views, and RLS policies applied successfully.');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[db:migrate] Error:', err);
  process.exit(1);
});
