import test from 'node:test';
import assert from 'node:assert/strict';
import { RateGate, TmsClient, TmsError } from '../server/src/tms/client.ts';

function clock() {
  let time = 0;
  const sleeps = [];
  return {
    now: () => time,
    sleep: async (ms) => { sleeps.push(ms); time += ms; },
    sleeps,
  };
}
function client(fetcher, maxAttempts = 3) {
  const c = clock();
  return { c, tms: new TmsClient('test-key', { clock: c, gate: new RateGate(c), fetch: fetcher, maxAttempts }) };
}
const json = (value, init = {}) => new Response(JSON.stringify(value), init);

test('rate gate serializes concurrent calls per key in a rolling minute', async () => {
  const c = clock();
  const gate = new RateGate(c);
  await Promise.all(Array.from({ length: 30 }, () => gate.acquire('a')));
  await gate.acquire('b');
  assert.equal(c.now(), 0);
  await gate.acquire('a');
  assert.deepEqual(c.sleeps, [60_000]);
  assert.equal(c.now(), 60_000);
});

test('follows open NDR pages and rejects a non-advancing page', async () => {
  const urls = [];
  const { tms } = client(async (url) => {
    urls.push(String(url));
    return json({ data: [], next_page: urls.length === 1 ? 2 : null });
  });
  const pages = [];
  for await (const page of tms.openNdrPages()) pages.push(page);
  assert.equal(pages.length, 2);
  assert.match(urls[0], /status=open&page=1&per_page=50$/);
  assert.match(urls[1], /page=2&per_page=50$/);
  const bad = client(async () => json({ next_page: 1 })).tms;
  await assert.rejects(async () => { for await (const page of bad.openNdrPages()) void page; }, /Invalid TMS next page/);
});
test('retries a lost write response with the same key and payload', async () => {
  const calls = [];
  let applied = 0;
  const ledger = new Map();
  const { tms, c } = client(async (url, init) => {
    const headers = new Headers(init.headers);
    const key = headers.get('Idempotency-Key');
    calls.push({ url: String(url), key, body: init.body, auth: headers.get('Authorization') });
    if (!ledger.has(key)) { ledger.set(key, init.body); applied++; throw new Error('lost response'); }
    assert.equal(ledger.get(key), init.body);
    return json({ ok: true });
  });
  const result = await tms.reattempt('AWB_1', { date: '2026-12-26', slot: 'morning', note: '' }, 'operation-1');
  assert.deepEqual(result, { ok: true });
  assert.equal(applied, 1);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0].key, 'operation-1');
  assert.equal(calls[0].auth, 'Bearer test-key');
  assert.match(calls[0].url, /\/v1\/shipments\/AWB_1\/reattempt$/);
  assert.deepEqual(c.sleeps, [500]);
});

test('honors Retry-After and backs off on server errors', async () => {
  let calls = 0;
  const { tms, c } = client(async () => {
    calls++;
    if (calls === 1) return new Response('', { status: 429, headers: { 'Retry-After': '3' } });
    if (calls === 2) return new Response('', { status: 503 });
    return json({ awb: 'A' });
  });
  assert.deepEqual(await tms.getShipment('A'), { awb: 'A' });
  assert.equal(calls, 3);
  assert.deepEqual(c.sleeps, [3000, 1000]);
});

test('fails closed on invalid inputs without making a request', async () => {
  let calls = 0;
  const { tms } = client(async () => { calls++; return json({}); });
  await assert.rejects(tms.getShipment('../x'), /Invalid AWB/);
  await assert.rejects(tms.getPincode('12'), /Invalid pincode/);
  await assert.rejects(tms.optOut('A', ' '), /Idempotency key is required/);
  assert.equal(calls, 0);
});

test('does not retry 4xx and does not expose response bodies', async () => {
  let calls = 0;
  const { tms } = client(async () => { calls++; return new Response('secret response', { status: 400 }); });
  await assert.rejects(tms.getShipment('A'), (error) => {
    assert.ok(error instanceof TmsError);
    assert.equal(error.status, 400);
    assert.equal(error.uncertain, false);
    assert.doesNotMatch(String(error), /secret|test-key/);
    return true;
  });
  assert.equal(calls, 1);
});

test('marks an exhausted write as uncertain without leaking transport errors', async () => {
  let calls = 0;
  const { tms } = client(async () => { calls++; throw new Error('test-key secret'); }, 2);
  await assert.rejects(tms.optOut('A', 'op'), (error) => {
    assert.ok(error instanceof TmsError);
    assert.equal(error.uncertain, true);
    assert.doesNotMatch(String(error), /secret|test-key/);
    return true;
  });
  assert.equal(calls, 2);
});

test('returns long Retry-After to the caller instead of retrying early', async () => {
  let calls = 0;
  const { tms, c } = client(async () => {
    calls++;
    return new Response('', { status: 429, headers: { 'Retry-After': '120' } });
  });
  await assert.rejects(tms.getShipment('A'), (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.retryAfterMs, 120_000);
    return true;
  });
  assert.equal(calls, 1);
  assert.deepEqual(c.sleeps, []);
});

test('uses HTTP-date Retry-After and handles 204', async () => {
  let calls = 0;
  const { tms, c } = client(async () => {
    calls++;
    if (calls === 1) return new Response('', { status: 429, headers: { 'Retry-After': new Date(7000).toUTCString() } });
    return new Response(null, { status: 204 });
  });
  assert.equal(await tms.optOut('A', 'op'), null);
  assert.deepEqual(c.sleeps, [7000]);
});
test('uncertainty survives a later 429', async () => {
  let calls = 0;
  const { tms } = client(async () => {
    if (++calls === 1) throw new Error('lost');
    return new Response('', { status: 429 });
  }, 2);
  await assert.rejects(tms.optOut('A', 'op'), (error) => error.uncertain === true && error.status === 429);
});
test('a 429 defers subsequent requests for the same key', async () => {
  const c = clock();
  const gate = new RateGate(c);
  const options = { clock: c, gate, maxAttempts: 1 };
  const throttled = new TmsClient('a', { ...options, fetch: async () => new Response('', { status: 429, headers: { 'Retry-After': '5' } }) });
  const times = [];
  const fetcher = async () => { times.push(c.now()); return json({}); };
  const same = new TmsClient('a', { ...options, fetch: fetcher });
  const other = new TmsClient('b', { ...options, fetch: fetcher });
  await assert.rejects(throttled.getShipment('A'), TmsError);
  await other.getShipment('A');
  await same.getShipment('A');
  assert.deepEqual(times, [0, 5000]);
});

test('an unreadable successful write is uncertain', async () => {
  const { tms } = client(async () => new Response('not json', { status: 200 }), 1);
  await assert.rejects(tms.optOut('A', 'op'), (error) => error instanceof TmsError && error.uncertain);
});
