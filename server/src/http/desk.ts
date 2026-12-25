import { pilotReport } from '../metrics.ts';
import express from 'express';
import type { ErrorRequestHandler } from 'express';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { z } from 'zod';
import { ConversationStore } from '../db/conversation-store.ts';
import { deskAccess, type Principal } from './auth.ts';

const conversation = z.uuidv4().lowercase();
const filters = z.strictObject({
  uncertain:z.literal('true').optional(),
  suffix:z.string().regex(/^[a-zA-Z0-9_-]{4}$/).optional(),
  status:z.enum(['open','confirming','authorized','handoff','resolved','opted-out']).optional(),
  reason:z.enum(['ADDRESS_ISSUE','CUSTOMER_NOT_REACHABLE','FUTURE_DELIVERY_REQUESTED','COD_NOT_READY','CUSTOMER_REFUSED']).optional(),
  page:z.coerce.number().int().min(0).max(100000).default(0),
});
const pageSize = 30;
export function createDesk(pool: Pool, tenant: string, token: string | Principal[],
  check?: (id:string)=>Promise<{checked:number;settled:number}>,
  simulateTurn?: (id:string,text:string)=>Promise<{messages:{text:string}[]}>) {
  const app = express();
  const store = new ConversationStore(pool);
  app.disable('x-powered-by');
  app.use((_req,res,next) => {
    res.set({
      'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
      'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    });
    next();
  });
  app.use('/api/desk',deskAccess(token));
  app.get('/api/desk', async (req,res) => {
    const parsed = filters.safeParse(req.query);
    if (!parsed.success) return res.status(400).end();
    const { status,reason,page } = parsed.data;
    const { rows } = await pool.query(`
      SELECT c.id, CASE WHEN length(c.awb)>4 THEN right(c.awb,4) ELSE '••••' END AS suffix, c.reason, c.language, c.state->>'status' AS status,
        c.operator_owned, c.owner_id=$6 AS mine, c.updated_at,
        (SELECT w.state FROM confirmed_write_operations w WHERE w.tenant_id=c.tenant_id AND w.awb=c.awb AND c.id::text=split_part(w.decision_id,':',1)
         ORDER BY CASE WHEN w.state='uncertain' THEN 0 ELSE 1 END, w.updated_at DESC LIMIT 1) AS write_state
      FROM conversations c WHERE c.tenant_id=$1 AND c.reason IS NOT NULL
        AND ($2::text IS NULL OR c.state->>'status'=$2) AND ($3::text IS NULL OR c.reason=$3)
        AND ($7::text IS NULL OR (length(c.awb)>4 AND lower(right(c.awb,4))=lower($7)))
        AND (NOT $8::boolean OR EXISTS (SELECT 1 FROM confirmed_write_operations w WHERE w.tenant_id=c.tenant_id
          AND w.awb=c.awb AND c.id::text=split_part(w.decision_id,':',1) AND w.state='uncertain'))
      ORDER BY c.updated_at DESC,c.id LIMIT $4 OFFSET $5`,[tenant,status,reason,pageSize+1,pageSize*page,res.locals.actor,parsed.data.suffix,parsed.data.uncertain==='true']);
    const { rows:[metrics] } = await pool.query(`
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE state->>'status'='resolved')::int AS resolved,
        count(*) FILTER (WHERE state->>'status'='handoff' AND NOT operator_owned)::int AS waiting,
        (SELECT count(*)::int FROM confirmed_write_operations WHERE tenant_id=$1 AND state='uncertain') AS uncertain
      FROM conversations WHERE tenant_id=$1 AND reason IS NOT NULL`, [tenant]);
    return res.json({ canCheck:Boolean(check) && res.locals.role==='operator', canSimulate:Boolean(simulateTurn) && res.locals.role==='operator', pilot:await pilotReport(pool,tenant), canOperate:res.locals.role==='operator', items:rows.slice(0,pageSize), more:rows.length>pageSize, metrics });
  });
  app.get('/api/desk/:id',async (req,res) => {
    const id = conversation.safeParse(req.params.id);
    if (!id.success) return res.status(404).end();
    const found = await pool.query('SELECT delivery_outcome FROM conversations WHERE tenant_id=$1 AND id=$2 AND reason IS NOT NULL',[tenant,id.data]);
    if (!found.rowCount) return res.status(404).end();
    const activity = await pool.query(`SELECT source, kind, action, occurred_at FROM rescue_activity
      WHERE tenant_id=$1 AND conversation_id=$2 ORDER BY id DESC LIMIT 100`,[tenant,id.data]);
    return res.json({ outcome:found.rows[0].delivery_outcome, inbox:await store.inbox(tenant,id.data), activity:activity.rows.reverse() });
  });
  // Available only in the local simulator. The sandbox launcher does not
  // provide this callback.
  if (simulateTurn) app.post('/api/desk/:id/simulate',express.json({limit:'8kb'}),async (req,res) => {
    const id=conversation.safeParse(req.params.id);
    const input=z.object({text:z.string().trim().min(1).max(2000)}).safeParse(req.body);
    if (!id.success || !input.success) return res.status(400).end();
    const found=await pool.query('SELECT id FROM conversations WHERE tenant_id=$1 AND id=$2 AND reason IS NOT NULL',[tenant,id.data]);
    if (!found.rowCount) return res.status(404).end();
    return res.json(await simulateTurn(id.data,input.data.text));
  });
  app.post('/api/desk/:id/reconcile',async (req,res) => {
    const id=conversation.safeParse(req.params.id);
    if (!check || !id.success) return res.status(404).end();
    const found=await pool.query('SELECT id FROM conversations WHERE tenant_id=$1 AND id=$2 AND reason IS NOT NULL',[tenant,id.data]);
    if (!found.rowCount) return res.status(404).end();
    return res.json(await check(id.data));
  });
  app.post('/api/desk/:id/inbox/:kind',async (req,res) => {
    const id = conversation.safeParse(req.params.id);
    const kind = z.enum(['clarify','review']).safeParse(req.params.kind);
    if (!id.success || !kind.success) return res.status(404).end();
    const found = await pool.query('SELECT id FROM conversations WHERE tenant_id=$1 AND id=$2 AND reason IS NOT NULL',[tenant,id.data]);
    if (!found.rowCount) return res.status(404).end();
    const delivered=await store.deliverTemplate(tenant,id.data,kind.data,res.locals.actor);
    return res.status(delivered ? 204 : 409).end();
  });
  app.post('/api/desk/:id/draft/:kind',async (req,res) => {
    const id = conversation.safeParse(req.params.id);
    const kind = z.enum(['clarify','review']).safeParse(req.params.kind);
    if (!id.success || !kind.success) return res.status(404).end();
    const exists = await pool.query('SELECT id FROM conversations WHERE tenant_id=$1 AND id=$2 AND reason IS NOT NULL',[tenant,id.data]);
    if (!exists.rowCount) return res.status(404).end();
    const text = await store.prepareReply(tenant,id.data,kind.data,res.locals.actor);
    return text ? res.json({text}) : res.status(409).end();
  });
  app.post('/api/desk/:id/takeover',async (req,res) => {
    const id = conversation.safeParse(req.params.id);
    if (!id.success) return res.status(404).end();
    const exists = await pool.query('SELECT id FROM conversations WHERE tenant_id=$1 AND id=$2 AND reason IS NOT NULL',[tenant,id.data]);
    if (!exists.rowCount) return res.status(404).end();
    const changed = await store.takeover(tenant,id.data,res.locals.actor);
    return res.status(changed ? 204 : 409).end();
  });
  app.use(express.static(fileURLToPath(new URL('../../desk/',import.meta.url)),{cacheControl:false,redirect:false}));
  app.use((_req,res) => { res.status(404).end(); });
  const errors: ErrorRequestHandler = (_error,_req,res,_next) => { res.status(503).end(); };
  app.use(errors);
  return app;
}
