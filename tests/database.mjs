import { simulation } from '../server/src/synthetic/database.mjs';
import pg from 'pg';
import assert from 'node:assert/strict';

const socket = process.env.NDR_TEST_SOCKET;
export const engine = socket ? 'PostgreSQL' : 'SQLite simulation';

export async function database() {
  if (!socket) return simulation();
  assert.match(socket,/^\/tmp\/ndr-ledger\.[A-Za-z0-9]{6}$/);
  const pool = new pg.Pool({host:socket,port:55439,database:'ndr_ledger_test',user:process.env.USER});
  const { rows:[row] } = await pool.query("SELECT current_database() AS db, current_setting('data_directory') AS dir, current_setting('listen_addresses') AS listen");
  assert.deepEqual(row,{db:'ndr_ledger_test',dir:socket+'/data',listen:''});
  return pool;
}
