import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createEvalApp } from '../server/src/http/eval-app.ts';
async function withApp(enabled, service, run) {
  const server = createEvalApp(enabled, service).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}
const send = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
test('disabled eval route never invokes service', async () => {
  let calls = 0;
  const service = { start: async () => { calls++; }, turn: async () => { calls++; } };
  await withApp(false, service, async base => {
    const res = await send(`${base}/api/eval/conversations`, { awb: 'TEST-1', tms_api_key: 'fake-key' });
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(calls, 0);
  });
});
test('contract seam validates inputs and waits for turn processing', async () => {
  const id = randomUUID();
  let started;
  let release;
  let signalEntered;
  const entered = new Promise(resolve => { signalEntered = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  const service = {
    start: async input => { started = input; return { conversation_id: id, messages: [{ text: 'Hello' }] }; },
    turn: async (conversation, text) => { assert.equal(conversation, id); assert.equal(text, 'yes'); signalEntered(); return pending; },
  };
  await withApp(true, service, async base => {
    const path = `${base}/api/eval/conversations`;
    const invalid = await send(path, { awb: '../bad', tms_api_key: 'fake-key' });
    assert.equal(invalid.status, 400);
    assert.equal(started, undefined);
    const badKey = await send(path, { awb: 'TEST-1', tms_api_key: 'fake' + String.fromCharCode(0) });
    assert.equal(badKey.status, 400);
    assert.equal(started, undefined);
    const extra = await send(path, { awb: 'TEST-1', tms_api_key: 'fake-key', extra: true });
    assert.equal(extra.status, 400);
    const res = await send(path, { awb: 'TEST-1', tms_api_key: 'fake-key' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { conversation_id: id, messages: [{ text: 'Hello' }] });
    assert.deepEqual(started, { awb: 'TEST-1', tms_api_key: 'fake-key' });
    let finished = false;
    const reply = send(`${path}/${id}/messages`, { text: 'yes' }).then(r => { finished = true; return r; });
    try {
      await entered;
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(finished, false);
    } finally { release({ messages: [{ text: 'Done' }] }); }
    const turn = await reply;
    assert.deepEqual(await turn.json(), { messages: [{ text: 'Done' }] });
    assert.equal((await send(`${path}/not-a-uuid/messages`, { text: 'yes' })).status, 400);
  });
});
test('malformed bodies and service errors do not expose details', async () => {
  const secret = 'synthetic-secret';
  const service = { start: async () => { throw new Error(secret); }, turn: async () => ({ messages: [], secret }) };
  await withApp(true, service, async base => {
    const path = `${base}/api/eval/conversations`;
    const missing = await fetch(`${base}/${secret}`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.text()).includes(secret), false);
    const malformed = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
    assert.equal(malformed.status, 400);
    const tooLarge = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(17000) }) });
    assert.equal(tooLarge.status, 413);
    const failed = await send(path, { awb: 'TEST-1', tms_api_key: 'fake-key' });
    assert.equal(failed.status, 503);
    assert.equal((await failed.text()).includes(secret), false);
    const badOutput = await send(`${path}/${randomUUID()}/messages`, { text: 'yes' });
    assert.equal(badOutput.status, 503);
    assert.equal((await badOutput.text()).includes(secret), false);
  });
});
