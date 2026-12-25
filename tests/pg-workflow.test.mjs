import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database, engine } from './database.mjs';
import { ConversationStore } from '../server/src/db/conversation-store.ts';
import { PgTmsDispatcher } from '../server/src/tms/pg-dispatcher.ts';
import { syntheticTms } from '../server/src/synthetic/tms.ts';
import { createRescue } from '../server/src/rescue.ts';

test('PostgreSQL: independent workers share a gate, commit one claim and reconcile one receipt',
  { skip:engine !== 'PostgreSQL', timeout:45000 },async t => {
    const pools = [];
    t.after(async () => Promise.all(pools.map(p => p.end())));
    for (let i=0;i<4;i++) pools.push(await database());
    const ids = await Promise.all(pools.map(async p => (await p.query('SELECT pg_backend_pid() AS pid')).rows[0].pid));
    assert.equal(new Set(ids).size,4);
    const tenant=randomUUID(), key=randomUUID(), secret=randomUUID(), awb='TEST-'+randomUUID();
    const fixture = {awb,city:'Test City',reason:'COD_NOT_READY',language:'en'};
    const fake = syntheticTms(key,[fixture]);
    const starts = [];
    const transport = async (url,init) => {
      starts.push({ms:performance.now(),method:init.method});
      return fake.transport(url,init);
    };
    const services = [0,1].map(i=>createRescue({pool:pools[i],tenant,key,transport,
      dispatcher:new PgTmsDispatcher(pools[i+2],secret)}));
    const store = new ConversationStore(pools[0]);
    const id = await store.create(tenant,awb,fixture);
    await services[0].hooks.turn(id,'switch to prepaid');
    const {state} = await store.read(tenant,id);
    const accepted = await store.accept(tenant,id,state,{type:'confirm',revision:state.revision,yes:true},new Date());
    await Promise.all(services.map(s=>s.worker.run(id,accepted.write.id)));
    assert.equal(starts.filter(s=>s.method==='POST').length,1);
    for (let i=1;i<starts.length;i++) assert.ok(starts[i].ms-starts[i-1].ms>=2100);
    assert.equal(fake.shipments.get(awb).receipts.length,1);
    assert.equal((await store.read(tenant,id)).state.status,'resolved');
    const activity = await pools[1].query("SELECT kind FROM rescue_activity WHERE tenant_id=$1 AND conversation_id=$2 AND source='tms' ORDER BY id",[tenant,id]);
    assert.deepEqual(activity.rows.map(r=>r.kind),['pending','in_flight','succeeded']);
  });

test('PostgreSQL: upgrade preserves existing tenant heads, events and pending operations',
  {skip:engine!=='PostgreSQL'},async t=>{
    const {readFile}=await import('node:fs/promises');
    const pool=await database();
    t.after(()=>pool.end());
    const c=await pool.connect();
    const migrate=async file=>c.query(await readFile('server/db/migrations/'+file+'.sql','utf8'));
    try {
      await c.query('BEGIN');
      await c.query('CREATE SCHEMA upgrade_fixture');
      await c.query('SET LOCAL search_path TO upgrade_fixture');
      for (const file of ['001_write_ledger','002_tms_dispatch','003_conversations','004_timeline']) await migrate(file);
      const ids=[randomUUID(),randomUUID()];
      const key=randomUUID();
      for (const id of ids) {
        await c.query(`INSERT INTO conversations (tenant_id,id,awb,state)
          VALUES ($1,$2,'SHARED','{"status":"authorized","revision":1}')`,[id,id]);
        await c.query(`INSERT INTO conversation_events (tenant_id,conversation_id,revision,status,event_type)
          VALUES ($1,$2,1,'authorized','confirm')`,[id,id]);
      }
      await c.query(`INSERT INTO confirmed_write_operations
        (id,tenant_id,decision_id,awb,action,payload,idempotency_key)
        VALUES ($1,$2,$3,'SHARED','payment-mode','{"mode":"prepaid"}',$4)`,
        [randomUUID(),ids[0],ids[0]+':1',key]);
      await migrate('005_rescue');
      await migrate('006_operations');
      const heads=await c.query('SELECT tenant_id,current_id FROM shipment_heads');
      assert.equal(heads.rowCount,2);
      for (const id of ids) assert.ok(heads.rows.some(r=>r.tenant_id===id && r.current_id===id));
      assert.equal((await c.query("SELECT * FROM conversation_events WHERE event_type='confirm'")).rowCount,2);
      assert.equal((await c.query('SELECT * FROM synthetic_inbox')).rowCount,0);
      assert.equal((await c.query("UPDATE confirmed_write_operations SET state='uncertain' WHERE idempotency_key=$1 AND state='pending'",[key])).rowCount,1);
      assert.deepEqual((await c.query('SELECT tenant_id,conversation_id,kind FROM rescue_activity')).rows,
        [{tenant_id:ids[0],conversation_id:ids[0],kind:'uncertain'}]);
      await assert.rejects(c.query(`INSERT INTO conversations (tenant_id,id,awb,state,incident_id)
        VALUES ($1,$2,'SHARED','{"status":"open"}','second')`,[ids[0],randomUUID()]),
        {code:'23505',constraint:'shipment_active'});
    } finally {
      try { await c.query('ROLLBACK'); } finally { c.release(); }
    }
  });

test('PostgreSQL: expired lease audit can commit while a conversation writer holds its lock',
  {skip:engine!=='PostgreSQL',timeout:15000},async t=>{
    const {WriteLedger}=await import('../server/src/db/write-ledger.ts');
    const pool=await database();
    t.after(()=>pool.end());
    const tenant=randomUUID(),awb=randomUUID();
    const id=await new ConversationStore(pool).create(tenant,awb);
    const ledger=new WriteLedger(pool);
    const op=await ledger.register({tenantId:tenant,awb,decisionId:id+':1',action:'opt-out',payload:{}});
    await ledger.claimPending(tenant,op.id);
    await pool.query("UPDATE confirmed_write_operations SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",[op.id]);
    const recovery=await pool.connect();
    try {
      await recovery.query('BEGIN');
      await recovery.query("SET LOCAL lock_timeout='2s'");
      // Exercise the real store lock and keep it held while the trigger runs on a second session.
      await new ConversationStore(pool).locked(tenant,id,async writer=>{
        assert.equal(await new WriteLedger(recovery).recoverExpired(tenant),1);
        await recovery.query('COMMIT');
        const audit=await writer.query("SELECT kind FROM rescue_activity WHERE tenant_id=$1 AND kind='uncertain'",[tenant]);
        assert.equal(audit.rowCount,1);
      });
    } finally {
      try { await recovery.query('ROLLBACK'); } finally { recovery.release(); }
    }
  });
