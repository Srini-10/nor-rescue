import test from 'node:test';
import assert from 'node:assert/strict';
import { schedule } from '../server/src/scheduler.ts';
import { setImmediate as flush } from 'node:timers/promises';

test('slow and failed jobs leave other scheduler work running, never overlap, and drain at shutdown',async()=>{
  const gate=Promise.withResolvers();
  let polls=0, deadlines=0, drained=false;
  const errors=[];
  const scheduler=schedule({
    poll:async()=>{polls++;await gate.promise;},
    deadlines:async()=>{deadlines++;},
    outcomes:async()=>{throw new Error('private upstream detail');},
  },name=>errors.push(name));
  try {
    scheduler.run();
    scheduler.run();
    await flush();
    scheduler.run();
    await flush();
    assert.equal(polls,1);
    assert.equal(deadlines,2);
    assert.deepEqual(errors,['outcomes','outcomes']);
    const stopped=scheduler.stop().then(()=>{drained=true;});
    await flush();
    assert.equal(drained,false);
    gate.resolve();
    await stopped;
    scheduler.run();
    await flush();
    assert.equal(deadlines,2);
  } finally { gate.resolve(); await scheduler.stop(); }
});
