import { DatabaseSync } from 'node:sqlite';

// Disposable local simulation only. PostgreSQL remains the concurrency test target.
export function simulation() {
  const db = new DatabaseSync(':memory:');
  db.function('clock_timestamp',() => new Date().toISOString());
  // Send UTC ISO strings for both default and updated timestamps. SQLite's
  // CURRENT_TIMESTAMP omits the zone and browsers can read it as local time.
  db.exec(`
    CREATE TABLE synthetic_inbox(id INTEGER PRIMARY KEY,tenant_id,conversation_id,source,template,actor_id,delivered_at DEFAULT (clock_timestamp()),
      UNIQUE(tenant_id,conversation_id,source,template));
    CREATE TABLE shipment_heads(tenant_id,awb,current_id,PRIMARY KEY(tenant_id,awb));
    CREATE TABLE conversations(id TEXT PRIMARY KEY,tenant_id,awb,state,reason,language,city,due_at,
      owner_id,ndr_started_at,contacted_at,resolved_at,delivery_outcome,cost_paise,incident_id,offered_revision,operator_owned DEFAULT 0,updated_at DEFAULT (clock_timestamp()));
    CREATE UNIQUE INDEX incident_once ON conversations(tenant_id,awb,COALESCE(incident_id,''));
    CREATE UNIQUE INDEX shipment_active ON conversations(tenant_id,awb) WHERE state->>'status'<>'resolved';
    CREATE TABLE confirmed_write_operations(id TEXT PRIMARY KEY,tenant_id,decision_id,awb,action,payload,idempotency_key UNIQUE,
      state DEFAULT 'pending',attempts DEFAULT 0,lease_token,lease_until,last_error_code,updated_at DEFAULT (clock_timestamp()),
      UNIQUE(tenant_id,decision_id));
    CREATE TABLE conversation_events(id INTEGER PRIMARY KEY, tenant_id,conversation_id,revision,status,event_type,effect_type,action_kind,occurred_at DEFAULT (clock_timestamp()));
    CREATE TABLE rescue_activity(id INTEGER PRIMARY KEY, actor_id,tenant_id,conversation_id,source,kind,action,occurred_at DEFAULT (clock_timestamp()));
  `);
  for (const phase of ['INSERT','UPDATE OF state']) {
    db.exec(`CREATE TRIGGER track_${phase.split(' ')[0]} AFTER ${phase} ON confirmed_write_operations
      ${phase==='INSERT' ? '' : 'WHEN NEW.state<>OLD.state'}
      BEGIN INSERT INTO rescue_activity (tenant_id,conversation_id,source,kind,action)
      VALUES (NEW.tenant_id,substr(NEW.decision_id,1,36),'tms',NEW.state,NEW.action); END;`);
  }

  async function query(sql, params = []) {
    const values = [];
    const statement = sql.replace(/::(?:text|timestamptz|jsonb|uuid|boolean|integer|int|bigint)\b/g,'')
      .replaceAll(' FOR NO KEY UPDATE','').replaceAll(' FOR UPDATE','')
      .replaceAll("split_part(w.decision_id,':',1)",'substr(w.decision_id,1,36)')
      .replaceAll('right(c.awb,4)','substr(c.awb,-4)')
      .replace(/(clock_timestamp\(\)|\$4)\+interval '15 minutes'/g,"strftime('%Y-%m-%dT%H:%M:%fZ',$1,'+15 minutes')")
      .replace("clock_timestamp() + $4 * interval '1 millisecond'","strftime('%Y-%m-%dT%H:%M:%fZ','now',($4/1000)||' seconds')")
      .replace(/\$(\d+)/g,(_,i) => {
        const v = params[Number(i)-1];
        values.push(v instanceof Date ? v.toISOString() : typeof v === 'boolean' ? Number(v) : v ?? null);
        return '?';
      });
    const prepared = db.prepare(statement);
    if (!prepared.columns().length) return {rows:[],rowCount:Number(prepared.run(...values).changes)};
    const rows = prepared.all(...values).map(record => {
      const row = {...record};
      if (row.state?.startsWith('{')) row.state = JSON.parse(row.state);
      if (row.payload) row.payload = JSON.parse(row.payload);
      if (row.due_at) row.due_at = new Date(row.due_at);
      return row;
    });
    return {rows,rowCount:rows.length};
  }
  let tail = Promise.resolve();
  // Serialize single statements with transactions as there is only one connection.
  const standalone = async (...args) => {
    const prior = tail;
    const {promise,resolve} = Promise.withResolvers();
    tail = promise;
    await prior;
    try { return await query(...args); } finally { resolve(); }
  };
  return { query:standalone, end:async () => db.close(), connect:async () => {
    const prior = tail;
    const {promise,resolve} = Promise.withResolvers();
    tail = promise;
    await prior;
    return {query,release:resolve};
  }};
}
