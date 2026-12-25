import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../server/src/metrics.ts';
test('cohort measures use completed observations, inclusive SLA and all known costs',()=>{
  const at=n=>new Date(60000*n);
  const rows=[
    {ndr_started_at:at(0),contacted_at:at(30),resolved_at:at(70),delivery_outcome:'returned',cost_paise:500,reattempt:true},
    {ndr_started_at:at(0),contacted_at:at(32),resolved_at:at(90),delivery_outcome:'delivered',cost_paise:700,reattempt:true},
    {ndr_started_at:at(0),cost_paise:100},
  ];
  assert.deepEqual(summarize(rows),{cases:3,contacts:2,within30:1,contactMinutes:31,resolutionMinutes:80,resolved:2,
    returned:1,delivered:1,successful:1,attempted:2,rupeesPerRescue:13});
  rows[2].cost_paise=null;
  assert.equal(summarize(rows).rupeesPerRescue,null);
  assert.equal(summarize([]).contactMinutes,null);
});
