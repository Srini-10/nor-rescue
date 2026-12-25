import { schedule } from './scheduler.ts';
import { seedDesk } from './synthetic/desk.ts';
import pg from 'pg';
import { createDesk } from './http/desk.ts';
async function demo() {
  const socket = process.env.NDR_TEST_SOCKET;
  const token = process.env.NDR_DESK_TOKEN;
  if (!socket || !/^\/tmp\/ndr-ledger\.[A-Za-z0-9]{6}$/.test(socket) || (!token && !process.env.NDR_DESK_ACCOUNTS))
    throw new Error('Missing local configuration');
  const pool = new pg.Pool({ host:socket, port:55439, database:'ndr_ledger_test', user:process.env.PGUSER });
  try {
    const check = await pool.query("SELECT current_setting('data_directory') AS dir,current_setting('listen_addresses') AS listen");
    if (check.rows[0].dir !== socket+'/data' || check.rows[0].listen !== '') throw new Error('Unexpected database');
    const tenant = 'synthetic';
    const accounts = process.env.NDR_DESK_ACCOUNTS;
    const service = await seedDesk(pool,tenant);
    const app = createDesk(pool,tenant,accounts ? JSON.parse(accounts) : token,
      id=>service.worker.reconcile(id),(id,text)=>service.hooks.turn(id,text));
    const server = app.listen(4317,'127.0.0.1',() => console.log('Synthetic desk at http://127.0.0.1:4317'));
    const scheduler = schedule(service.jobs,name=>console.error('Synthetic job failed',name));
    await new Promise<void>((resolve,reject) => {
      server.once('error',reject);
      process.once('SIGINT',() => server.close(() => resolve()));
      process.once('SIGTERM',() => server.close(() => resolve()));
    }).finally(() => scheduler.stop());
  } finally {
    await pool.end();
  }
}
demo().catch(() => {
  console.error('Desk unavailable. Check the isolated cluster, port and NDR_DESK_TOKEN (32–256 characters).');
  process.exitCode = 1;
});
