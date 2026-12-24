import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { WriteLedger } from '../server/src/db/write-ledger.ts';

const socket = process.env.NDR_TEST_SOCKET;
const safe = typeof socket === 'string' && /^\/tmp\/ndr-ledger\.[A-Za-z0-9]{6}$/.test(socket);
test('durable write ledger on an isolated PostgreSQL cluster', { skip: !safe }, async (t) => {
  const pool = new pg.Pool({ host: socket, port: 55439, database: 'ndr_ledger_test', user: process.env.USER });
  try {
    const check = await pool.query("SELECT current_database() AS db, current_setting('data_directory') AS dir, current_setting('listen_addresses') AS listen");
    assert.equal(check.rows[0].db, 'ndr_ledger_test');
    assert.equal(check.rows[0].dir, `${socket}/data`);
    assert.equal(check.rows[0].listen, '');
    const ledger = new WriteLedger(pool);
    const tenant = `test-${randomUUID()}`;
    const other = `test-${randomUUID()}`;
    const input = { tenantId: tenant, decisionId: randomUUID(), awb: 'TEST-AWB', action: 'reattempt', payload: { date: '2026-12-26', slot: 'morning', note: 'வணக்கம்' } };
    const refs = await Promise.all(Array.from({ length: 12 }, () => ledger.register(input)));
    const ref = refs[0];
    assert.equal(new Set(refs.map((r) => r.id)).size, 1);
    assert.equal(new Set(refs.map((r) => r.idempotency_key)).size, 1);
    await assert.rejects(() => ledger.register({ ...input, payload: { date: '2026-12-27' } }), /Decision conflicts/);
    const isolated = await ledger.register({ ...input, tenantId: other });
    assert.notEqual(isolated.id, ref.id);
    assert.equal(await ledger.get(other, ref.id), null);
    assert.equal(await ledger.claimPending(other, ref.id), null);
    const attempts = await Promise.all(Array.from({ length: 8 }, () => ledger.claimPending(tenant, ref.id)));
    const claimed = attempts.filter(Boolean);
    assert.equal(claimed.length, 1);
    assert.deepEqual(claimed[0].payload, input.payload);
    assert.equal(claimed[0].idempotency_key, ref.idempotency_key);
    assert.equal(await ledger.finish(tenant, ref.id, randomUUID(), 'succeeded', null), false);
    assert.equal(await ledger.finish(other, ref.id, claimed[0].lease_token, 'succeeded', null), false);
    assert.equal(await ledger.finish(tenant, ref.id, claimed[0].lease_token, 'uncertain', 'transport'), true);
    assert.equal(await ledger.claimPending(tenant, ref.id), null);
    const replay = await ledger.claimUncertainForVerifiedReplay(tenant, ref.id);
    assert.equal(replay.idempotency_key, ref.idempotency_key);
    assert.deepEqual(replay.payload, input.payload);
    assert.equal(replay.attempts, 2);
    assert.equal(await ledger.finish(tenant, ref.id, claimed[0].lease_token, 'succeeded', null), false);
    assert.equal(await ledger.finish(tenant, ref.id, replay.lease_token, 'succeeded', null), true);
    assert.equal((await ledger.get(tenant, ref.id)).state, 'succeeded');
    assert.equal(await ledger.claimPending(tenant, ref.id), null);
    const abandoned = await ledger.register({ ...input, decisionId: randomUUID() });
    const stale = await ledger.claimPending(tenant, abandoned.id);
    await pool.query("UPDATE confirmed_write_operations SET lease_until = clock_timestamp() - interval '1 second' WHERE tenant_id = $1 AND id = $2", [tenant, abandoned.id]);
    assert.equal(await ledger.finish(tenant, abandoned.id, stale.lease_token, 'succeeded', null), false);
    assert.equal(await ledger.recoverExpired(other), 0);
    assert.equal(await ledger.recoverExpired(tenant), 1);
    assert.equal((await ledger.get(tenant, abandoned.id)).state, 'uncertain');
    const recovered = await ledger.claimUncertainForVerifiedReplay(tenant, abandoned.id);
    assert.equal(recovered.idempotency_key, abandoned.idempotency_key);
    assert.equal(await ledger.finish(tenant, abandoned.id, recovered.lease_token, 'failed', 'rejected'), true);
    await assert.rejects(() => ledger.register({ ...input, decisionId: randomUUID(), payload: [] }), /Invalid write payload/);
    await assert.rejects(() => ledger.register({ ...input, decisionId: randomUUID(), payload: { data: 'x'.repeat(13000) } }), /Invalid write payload/);
  } finally {
    await pool.end();
  }
});

test('mock lost response reuses the persisted operation key and payload', { skip: !safe }, async () => {
  const { TmsClient } = await import('../server/src/tms/client.ts');
  const pool = new pg.Pool({ host: socket, port: 55439, database: 'ndr_ledger_test', user: process.env.USER });
  try {
    const identity = await pool.query("SELECT current_database() AS db, current_setting('data_directory') AS dir, current_setting('listen_addresses') AS listen");
    assert.equal(identity.rows[0].db, 'ndr_ledger_test');
    assert.equal(identity.rows[0].dir, `${socket}/data`);
    assert.equal(identity.rows[0].listen, '');
    const tenant = `test-${randomUUID()}`;
    const ledger = new WriteLedger(pool);
    const ref = await ledger.register({ tenantId: tenant, decisionId: randomUUID(), awb: 'TEST-AWB', action: 'reattempt', payload: { date: '2026-12-26', slot: 'morning', note: '' } });
    const first = await ledger.claimPending(tenant, ref.id);
    const accepted = new Map();
    let sideEffects = 0;
    const mockFetch = async (_url, options) => {
      const key = options.headers['Idempotency-Key'];
      if (!accepted.has(key)) {
        accepted.set(key, options.body);
        sideEffects++;
        throw new Error('mock response lost after success');
      }
      assert.equal(options.body, accepted.get(key));
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const fakeKey = `fake-${randomUUID()}`;
    const client = new TmsClient(fakeKey, { fetch: mockFetch, maxAttempts: 1 });
    await assert.rejects(() => client.reattempt(first.awb, first.payload, first.idempotency_key), (error) => error.uncertain === true);
    assert.equal(await ledger.finish(tenant, ref.id, first.lease_token, 'uncertain', 'transport'), true);
    // Reconstruct the ledger client. Replay is permitted here only because the mock proves idempotency.
    const resumed = new WriteLedger(pool);
    const replay = await resumed.claimUncertainForVerifiedReplay(tenant, ref.id);
    assert.equal(replay.idempotency_key, first.idempotency_key);
    const answer = await new TmsClient(fakeKey, { fetch: mockFetch, maxAttempts: 1 }).reattempt(replay.awb, replay.payload, replay.idempotency_key);
    assert.deepEqual(answer, { ok: true });
    assert.equal(sideEffects, 1);
    assert.equal(await resumed.finish(tenant, ref.id, replay.lease_token, 'succeeded', null), true);
    assert.equal((await resumed.get(tenant, ref.id)).state, 'succeeded');
  } finally {
    await pool.end();
  }
});
