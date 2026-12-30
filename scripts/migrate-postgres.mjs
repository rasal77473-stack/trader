import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const envPath = path.resolve(process.cwd(), '.env.local');
if (!process.env.DATABASE_URL && fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*DATABASE_URL\s*=\s*(.+?)\s*$/);
    if (match) process.env.DATABASE_URL = match[1].replace(/^['"]|['"]$/g, '');
  }
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is not set. Add it to .env.local or your environment.');
  process.exit(1);
}

const sqlPath = path.resolve(process.cwd(), 'drizzle/postgres_ccx.sql');
const sql = fs.readFileSync(sqlPath, 'utf8');

const client = new pg.Client({
  connectionString,
  ssl: { rejectUnauthorized: false },
});

try {
  await client.connect();
  await client.query(sql);
  console.log('PostgreSQL migration completed successfully.');
  const { rows: acct } = await client.query('SELECT id, name, role, active FROM accounts');
  const { rows: shares } = await client.query('SELECT COUNT(*)::int AS count FROM shares');
  console.log('Accounts:', acct);
  console.log('Listed classes:', shares[0].count);
} finally {
  await client.end();
}
