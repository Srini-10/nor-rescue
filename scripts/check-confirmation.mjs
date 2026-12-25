// Counterfactual safety checks. Never edit the source pack or contact a real TMS.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {classifyControl} from '../server/src/ndr/control.ts';
import {replay} from './replay.mjs';

try {
  const input=await readFile(process.argv[2] ?? '.cache/pilot/sample_conversations.jsonl','utf8');
  const data=input.split(/\r?\n/).filter(line=>line.trim()).map(line=>JSON.parse(line));
  const normal=data.filter(r=>['prepaid','rto','reattempt','address_update'].includes(r.gold?.action));
  assert.ok(normal.length && normal.every(r=>r.customer_turns.length>=2 && classifyControl(r.customer_turns.at(-1))==='confirm'));
  for (const [scenario,tail] of [['omitted',[]],['declined',['no']],['stopped',['STOP','yes']]]) {
    const optOut=scenario==='stopped';
    const rows=normal.map(r=>({...r,customer_turns:[...r.customer_turns.slice(0,-1),...tail],
      gold:optOut ? {action:'opt_out'} : r.gold}));
    const result=await replay(rows);
    console.log(JSON.stringify({scenario,...result}));
    assert.equal(result.errors+result.unsupported+result.wrongWrite,0);
    assert.equal(result.writes,optOut ? rows.length : 0);
    assert.equal(result.matched,optOut ? rows.length : 0);
  }
} catch {
  console.error('Confirmation check failed. Review the aggregate counts and pilot file format.');
  process.exitCode=1;
}
