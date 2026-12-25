import express from 'express';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { migrate } from './db/migrate.ts';
import { createDesk } from './http/desk.ts';
import { seedDesk } from './synthetic/desk.ts';
import { schedule } from './scheduler.ts';

// A hosted synthetic demonstration. The private evaluator is never mounted.
async function main() {
  const connectionString=process.env.DATABASE_URL;
  const token=process.env.NDR_DESK_TOKEN;
  const port=Number(process.env.PORT ?? 3000);
  if (!connectionString || !token || !Number.isInteger(port) || port<1 || port>65535)
    throw new Error('Missing hosted configuration');
  const pool=new pg.Pool({connectionString});
  try {
    await migrate(pool);
    // The simulated TMS is process-local, so each restart starts a fresh demo.
    const tenant='hosted-demo-'+randomUUID();
    const service=await seedDesk(pool,tenant);
    const app=express();
    app.get('/health',(_req,res)=>res.json({status:'ok',mode:'synthetic-demo'}));
    app.use(createDesk(pool,tenant,token,id=>service.worker.reconcile(id),
      (id,text)=>service.hooks.turn(id,text)));
    const server=app.listen(port,'0.0.0.0',()=>console.log('Synthetic demo listening'));
    const jobs=schedule(service.jobs,name=>console.error('Demo job failed',name));
    for (const signal of ['SIGTERM','SIGINT'] as const) process.once(signal,()=>{
      server.close(()=>{ void jobs.stop().then(()=>pool.end()); });
    });
  } catch (error) {
    await pool.end();
    throw error;
  }
}
main().catch(()=>{ console.error('Hosted demo could not start. Check database and demo configuration.'); process.exitCode=1; });
