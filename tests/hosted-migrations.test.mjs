import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database } from './database.mjs';
import { migrate } from '../server/src/db/migrate.ts';

test('hosted migrations apply once in an isolated PostgreSQL schema',
  {skip:!process.env.NDR_TEST_SOCKET},async ()=>{
  const pool=await database();
  const client=await pool.connect();
  const schema='test_'+randomUUID().replaceAll('-','');
  try {
    await client.query('CREATE SCHEMA '+schema);
    await client.query('SET search_path TO '+schema);
    const sessionPool={connect:async()=>({query:client.query.bind(client),release(){}})};
    await migrate(sessionPool);
    await migrate(sessionPool);
    const result=await client.query('SELECT count(*)::int AS count FROM app_migrations');
    assert.equal(result.rows[0].count,6);
    assert.equal((await client.query('SELECT count(*)::int AS count FROM conversations')).rows[0].count,0);
  } finally {
    await client.query('RESET search_path');
    await client.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
    client.release();
    await pool.end();
  }
});
