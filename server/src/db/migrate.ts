import { readdir, readFile } from 'node:fs/promises';
import type { Pool } from 'pg';

// Apply the repository's numbered migrations once per database.
export async function migrate(pool: Pool, directory = new URL('../../db/migrations/',import.meta.url)) {
  const files=(await readdir(directory)).filter(name=>/^\d{3}_[a-z_]+\.sql$/.test(name)).sort();
  if (!files.length) throw new Error('No migrations found');
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(720614203)');
    await client.query('CREATE TABLE IF NOT EXISTS app_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const name of files) {
      const existing=await client.query('SELECT name FROM app_migrations WHERE name=$1',[name]);
      if (existing.rowCount) continue;
      await client.query(await readFile(new URL(name,directory),'utf8'));
      await client.query('INSERT INTO app_migrations(name) VALUES ($1)',[name]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
