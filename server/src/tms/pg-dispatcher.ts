import { createHmac } from 'node:crypto';
import type { Pool } from 'pg';

// Requires a session-pinned connection to the same PostgreSQL primary for every caller.
// All traffic for a TMS key must pass this dispatcher using the same HMAC secret.
// Work must have a bounded network timeout; the crash reservation is conservative, not a network delivery guarantee.
function retryDirective(response: Response): { ms: number; until: Date | null; blocked: boolean } {
  const base = { ms: 2200, until: null as Date | null, blocked: false };
  if (response.status !== 429 && response.status !== 503) return base;
  const header = response.headers.get('retry-after')?.trim();
  if (!header) return { ...base, ms: 65000 };
  if (/^\d+$/.test(header)) {
    const seconds = Number(header);
    if (!Number.isSafeInteger(seconds) || seconds > 86400) return { ...base, blocked: true };
    return { ...base, ms: Math.max(base.ms, seconds * 1000) };
  }
  const date = Date.parse(header);
  if (!Number.isFinite(date)) return { ...base, ms: 65000 };
  return { ...base, until: new Date(date) };
}

export class PgTmsDispatcher {
  private readonly pool: Pool;
  private readonly secret: string;
  constructor(pool: Pool, secret: string) {
    if (Buffer.byteLength(secret, 'utf8') < 32) throw new Error('Dispatcher secret must be at least 32 bytes');
    this.pool = pool;
    this.secret = secret;
  }
  async dispatch(key: string, work: () => Promise<Response>): Promise<Response> {
    if (!key || key !== key.trim() || key.length > 4096) throw new Error('Invalid TMS key');
    const digest = createHmac('sha256', this.secret).update(key).digest('hex');
    for (;;) {
      const client = await this.pool.connect();
      let locked = false;
      let broken = false;
      let waitMs = 0;
      const onError = () => { broken = true; };
      client.on('error', onError);
      try {
        await client.query('SELECT pg_advisory_lock(hashtextextended($1::text, 0))', [digest]);
        locked = true;
        await client.query('INSERT INTO tms_dispatch_state (key_hash) VALUES ($1) ON CONFLICT DO NOTHING', [digest]);
        const state = await client.query<{ blocked: boolean; wait_ms: string | null }>(`
          SELECT not_before = 'infinity'::timestamptz AS blocked,
            CASE WHEN not_before = 'infinity'::timestamptz THEN NULL
            ELSE GREATEST(0, CEIL(EXTRACT(EPOCH FROM (not_before - clock_timestamp())) * 1000))::text END AS wait_ms
          FROM tms_dispatch_state WHERE key_hash = $1`, [digest]);
        if (state.rows[0].blocked) throw new Error('TMS dispatch blocked for operator review');
        waitMs = Number(state.rows[0].wait_ms);
        if (!Number.isFinite(waitMs)) throw new Error('Invalid dispatch state');
        if (waitMs <= 0) {
          await client.query("UPDATE tms_dispatch_state SET not_before = clock_timestamp() + interval '65 seconds', updated_at = clock_timestamp() WHERE key_hash = $1", [digest]);
          const response = await work();
          if (broken) throw new Error('Dispatch database connection lost');
          const directive = retryDirective(response);
          await client.query(`
            UPDATE tms_dispatch_state SET not_before = CASE WHEN $2::boolean THEN 'infinity'::timestamptz
              ELSE GREATEST(clock_timestamp() + $3 * interval '1 millisecond', COALESCE($4::timestamptz, '-infinity'::timestamptz)) END,
              updated_at = clock_timestamp() WHERE key_hash = $1`,
            [digest, directive.blocked, directive.ms, directive.until]);
          return response;
        }
      } catch (error) {
        broken = true;
        throw error;
      } finally {
        if (locked && !broken) {
          try {
            await client.query('SELECT pg_advisory_unlock(hashtextextended($1::text, 0))', [digest]);
          } catch {
            broken = true;
          }
        }
        client.removeListener('error', onError);
        client.release(broken);
      }
      await new Promise(resolve => setTimeout(resolve, Math.min(waitMs, 60000)));
    }
  }
}
