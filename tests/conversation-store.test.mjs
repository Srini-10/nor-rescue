import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { ConversationStore } from '../server/src/db/conversation-store.ts';
import { WriteLedger } from '../server/src/db/write-ledger.ts';
const socket = process.env.NDR_TEST_SOCKET;
const safe = typeof socket === 'string' && /^\/tmp\/ndr-ledger\.[A-Za-z0-9]{6}$/.test(socket);
const now = new Date('2026-12-24T12:00:00Z');
const event = { type: 'propose', kind: 'reattempt', payload: { date: '2026-12-26', slot: 'morning', note: '' } };
test('conversation and write intent commit atomically under concurrent confirmation and STOP', { skip: !safe }, async () => {
  const pool = new pg.Pool({ host: socket, port: 55439, database: 'ndr_ledger_test', user: process.env.USER });
  try {
    const check = await pool.query("SELECT current_database() AS db, current_setting('data_directory') AS dir, current_setting('listen_addresses') AS listen");
    assert.equal(check.rows[0].db, 'ndr_ledger_test');
    assert.equal(check.rows[0].dir, `${socket}/data`);
    assert.equal(check.rows[0].listen, '');
    const store = new ConversationStore(pool);
    const tenant = `synthetic-${randomUUID()}`;
    const awb = `TEST-${randomUUID()}`;
    const id = await store.create(tenant, awb);
    await assert.rejects(store.create(tenant, awb), /already exists/);
    await assert.rejects(store.apply('other', id, event, now), /not found/);
    const offered = await store.apply(tenant, id, event, now);
    assert.equal(offered.effect.type, 'confirm');
    assert.equal(offered.write, null);
    const confirmation = { type: 'confirm', revision: offered.state.revision, yes: true };
    const results = await Promise.all(Array.from({ length: 8 }, () => store.apply(tenant, id, confirmation, now)));
    assert.equal(results.filter(r => r.effect?.type === 'dispatch').length, 1);
    const authorized = results.find(r => r.write);
    assert.equal(authorized.write.state, 'pending');
    const rows = await pool.query('SELECT action, state FROM confirmed_write_operations WHERE tenant_id = $1 AND decision_id LIKE $2', [tenant, `${id}:%`]);
    assert.deepEqual(rows.rows, [{ action: 'reattempt', state: 'pending' }]);
    const stopped = await store.apply(tenant, id, { type: 'stop' }, now);
    assert.equal(stopped.effect.type, 'opt-out');
    assert.equal(stopped.unsettled, false);
    const cancelled = await pool.query('SELECT action, state FROM confirmed_write_operations WHERE tenant_id = $1 AND decision_id LIKE $2 ORDER BY action', [tenant, `${id}:%`]);
    assert.deepEqual(cancelled.rows, [{ action: 'opt-out', state: 'pending' }, { action: 'reattempt', state: 'failed' }]);
    assert.equal((await store.apply(tenant, id, { type: 'stop' }, now)).write, null);
    assert.equal((await store.apply(tenant, id, { type: 'reminder' }, now)).effect, null);
    const hugeId = await store.create(tenant, `TEST-${randomUUID()}`);
    const huge = { type: 'propose', kind: 'address', payload: { line1: 'x'.repeat(13000), city: 'test', landmark: '', pincode: '560001' } };
    await assert.rejects(store.apply(tenant, hugeId, huge, now), /too large/);
    const unchanged = await pool.query('SELECT state FROM conversations WHERE id = $1', [hugeId]);
    assert.equal(unchanged.rows[0].state.status, 'open');
    assert.equal(unchanged.rows[0].state.revision, 0);
    const flightId = await store.create(tenant, `TEST-${randomUUID()}`);
    const flightOffer = await store.apply(tenant, flightId, event, now);
    const flight = await store.apply(tenant, flightId, { type: 'confirm', revision: flightOffer.state.revision, yes: true }, now);
    assert.ok(await new WriteLedger(pool).claimPending(tenant, flight.write.id));
    const stopFlight = await store.apply(tenant, flightId, { type: 'stop' }, now);
    assert.equal(stopFlight.unsettled, true);
    const raceId = await store.create(tenant, `TEST-${randomUUID()}`);
    const raceOffer = await store.apply(tenant, raceId, event, now);
    await Promise.all([store.apply(tenant, raceId, { type: 'stop' }, now), store.apply(tenant, raceId, { type: 'confirm', revision: raceOffer.state.revision, yes: true }, now)]);
    const race = await pool.query('SELECT state FROM conversations WHERE id = $1', [raceId]);
    assert.equal(race.rows[0].state.status, 'opted-out');
    const pending = await pool.query("SELECT count(*)::int AS n FROM confirmed_write_operations WHERE tenant_id = $1 AND decision_id LIKE $2 AND action <> 'opt-out' AND state = 'pending'", [tenant, `${raceId}:%`]);
    assert.equal(pending.rows[0].n, 0);
  } finally {
    await pool.end();
  }
});
test('coordinated claim serializes with STOP and checks current decision', { skip: !safe }, async () => {
  const pool = new pg.Pool({ host: socket, port: 55439, database: 'ndr_ledger_test', user: process.env.USER });
  try {
    const store = new ConversationStore(pool);
    const tenant = `claim-${randomUUID()}`;
    async function authorize() {
      const id = await store.create(tenant, `AWB-${randomUUID()}`);
      const offered = await store.apply(tenant, id, event, now);
      const result = await store.apply(tenant, id, { type: 'confirm', revision: offered.state.revision, yes: true }, now);
      return { id, op: result.write.id };
    }
    const first = await authorize();
    const stopped = await store.apply(tenant, first.id, { type: 'stop' }, now);
    assert.equal(await store.claimPending(tenant, first.id, first.op), null);
    assert.equal((await store.claimPending(tenant, first.id, stopped.write.id)).action, 'opt-out');
    const second = await authorize();
    const other = await authorize();
    assert.equal(await store.claimPending(tenant, second.id, other.op), null);
    const claims = await Promise.all(Array.from({ length: 8 }, () => store.claimPending(tenant, second.id, second.op)));
    assert.equal(claims.filter(Boolean).length, 1);
    assert.equal((await store.apply(tenant, second.id, { type: 'stop' }, now)).unsettled, true);
    const race = await authorize();
    const [claim, stop] = await Promise.all([store.claimPending(tenant, race.id, race.op), store.apply(tenant, race.id, { type: 'stop' }, now)]);
    assert.equal(stop.unsettled, Boolean(claim));
    assert.equal(await store.claimPending(tenant, race.id, race.op), null);
    const corrupt = await authorize();
    await pool.query("UPDATE confirmed_write_operations SET payload = '{}' WHERE id = $1", [corrupt.op]);
    assert.equal(await store.claimPending(tenant, corrupt.id, corrupt.op), null);
  } finally {
    await pool.end();
  }
});
