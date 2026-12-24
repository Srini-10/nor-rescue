import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import pg from 'pg';
import { PgTmsDispatcher } from '../server/src/tms/pg-dispatcher.ts';
import { TmsClient } from '../server/src/tms/client.ts';

const socket = process.env.NDR_TEST_SOCKET;
const safe = typeof socket === 'string' && /^\/tmp\/ndr-ledger\.[A-Za-z0-9]{6}$/.test(socket);
test('durable dispatch serializes across instances and reserves after failures', { skip: !safe }, async () => {
  const pool = new pg.Pool({ host: socket, port: 55439, database: 'ndr_ledger_test', user: process.env.USER });
  const secret = 'test-secret-'.repeat(4);
  const key = `synthetic-${randomUUID()}`;
  const digest = createHmac('sha256', secret).update(key).digest('hex');
  try {
    const check = await pool.query("SELECT current_database() AS db, current_setting('data_directory') AS dir, current_setting('listen_addresses') AS listen");
    assert.equal(check.rows[0].db, 'ndr_ledger_test');
    assert.equal(check.rows[0].dir, `${socket}/data`);
    assert.equal(check.rows[0].listen, '');
    const a = new PgTmsDispatcher(pool, secret);
    const b = new PgTmsDispatcher(pool, secret);
    const starts = [];
    await Promise.all([a, b, a].map(d => d.dispatch(key, async () => {
      starts.push(Date.now());
      return new Response(null, { status: 204 });
    })));
    assert.equal(starts.length, 3);
    assert.ok(starts[1] - starts[0] >= 2100);
    assert.ok(starts[2] - starts[1] >= 2100);
    const failureKey = `synthetic-${randomUUID()}`;
    const failureHash = createHmac('sha256', secret).update(failureKey).digest('hex');
    await assert.rejects(a.dispatch(failureKey, async () => { throw new Error('synthetic failure'); }), /synthetic failure/);
    const reserved = await pool.query("SELECT EXTRACT(EPOCH FROM (not_before - clock_timestamp())) AS remaining FROM tms_dispatch_state WHERE key_hash = $1", [failureHash]);
    assert.ok(Number(reserved.rows[0].remaining) > 60);
    const blockedKey = `synthetic-${randomUUID()}`;
    await a.dispatch(blockedKey, async () => new Response(null, { status: 429, headers: { 'Retry-After': '999999999' } }));
    await assert.rejects(b.dispatch(blockedKey, async () => { throw new Error('must not run'); }), /blocked for operator review/);
    const retryKey = `synthetic-${randomUUID()}`;
    const retryHash = createHmac('sha256', secret).update(retryKey).digest('hex');
    await a.dispatch(retryKey, async () => new Response(null, { status: 503, headers: { 'Retry-After': '10' } }));
    const retry = await pool.query("SELECT EXTRACT(EPOCH FROM (not_before - clock_timestamp())) AS remaining FROM tms_dispatch_state WHERE key_hash = $1", [retryHash]);
    assert.ok(Number(retry.rows[0].remaining) > 9);
    const noHeaderKey = `synthetic-${randomUUID()}`;
    const noHeaderHash = createHmac('sha256', secret).update(noHeaderKey).digest('hex');
    await a.dispatch(noHeaderKey, async () => new Response(null, { status: 429 }));
    const noHeader = await pool.query("SELECT EXTRACT(EPOCH FROM (not_before - clock_timestamp())) AS remaining FROM tms_dispatch_state WHERE key_hash = $1", [noHeaderHash]);
    assert.ok(Number(noHeader.rows[0].remaining) > 60);
    const clientKey = `synthetic-${randomUUID()}`;
    const clientStarts = [];
    const fetchMock = async () => {
      clientStarts.push(Date.now());
      return new Response('{"ok":true}', { status: 200 });
    };
    const c1 = new TmsClient(clientKey, { dispatcher: a, fetch: fetchMock, maxAttempts: 1 });
    const c2 = new TmsClient(clientKey, { dispatcher: b, fetch: fetchMock, maxAttempts: 1 });
    assert.deepEqual(await Promise.all([c1.getShipment('TEST1'), c2.getShipment('TEST2')]), [{ ok: true }, { ok: true }]);
    assert.equal(clientStarts.length, 2);
    assert.ok(clientStarts[1] - clientStarts[0] >= 2100);
    const row = await pool.query('SELECT key_hash FROM tms_dispatch_state WHERE key_hash = $1', [digest]);
    assert.equal(row.rows[0].key_hash, digest);
    assert.notEqual(row.rows[0].key_hash, key);
  } finally {
    await pool.end();
  }
});
