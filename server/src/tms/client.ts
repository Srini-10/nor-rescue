// TMS transport. Share one gate per API key within one process.
// A multi-process or restarted deployment needs a durable shared gate.
export type Clock = { now: () => number; sleep: (ms: number) => Promise<void> };
const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

type Bucket = { starts: number[]; tail: Promise<void>; notBefore: number };
export class RateGate {
  private buckets = new Map<string, Bucket>();
  defer(key: string, delay: number): void { const bucket = this.buckets.get(key); if (bucket) bucket.notBefore = Math.max(bucket.notBefore, this.clock.now() + delay); }
  private clock: Clock;
  constructor(clock: Clock = realClock) { this.clock = clock; }
  async acquire(key: string): Promise<void> {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { starts: [], tail: Promise.resolve() , notBefore: 0};
      this.buckets.set(key, bucket);
    }
    const current = bucket;
    const turn = current.tail.then(async () => {
      for (;;) {
        const now = this.clock.now();
        if (now < current.notBefore) { await this.clock.sleep(current.notBefore - now); continue; }
        current.starts = current.starts.filter((start) => start > now - 60_000);
        if (current.starts.length < 30) {
          current.starts.push(now);
          return;
        }
        await this.clock.sleep(Math.max(1, current.starts[0] + 60_000 - now));
      }
    });
    current.tail = turn.catch(() => {});
    await turn;
  }
}

export class TmsError extends Error {
  status?: number;
  uncertain: boolean;
  retryAfterMs?: number;
  constructor(message: string, status?: number, uncertain = false, retryAfterMs?: number) {
    super(message);
    this.name = 'TmsError';
    this.status = status;
    this.uncertain = uncertain;
    this.retryAfterMs = retryAfterMs;
  }
}

function retryAfterMs(value: string | null, now: number): number {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : 0;
}

export type Dispatcher = { dispatch(key: string, work: () => Promise<Response>): Promise<Response> };
// The default gate is process-local. Supply a durable dispatcher for shared traffic.
type Options = { dispatcher?: Dispatcher; gate?: RateGate; clock?: Clock; fetch?: typeof fetch; maxAttempts?: number; contract?: 'simulator' | 'sandbox' };
const sharedGate = new RateGate();
const baseUrl = 'https://d2fx6o52qv8n2b.cloudfront.net';
type Method = 'GET' | 'POST';
export type Action = 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out';

export class TmsClient {
  readonly contract: 'simulator' | 'sandbox';
  private key: string;
  private gate: RateGate;
  private dispatcher?: Dispatcher;
  private clock: Clock;
  private fetcher: typeof fetch;
  private maxAttempts: number;
  constructor(key: string, options: Options = {}) {
    this.contract = options.contract ?? 'simulator';
    if (!key.trim()) throw new Error('TMS key is required');
    this.key = key;
    this.gate = options.gate ?? sharedGate;
    this.dispatcher = options.dispatcher;
    this.clock = options.clock ?? realClock;
    this.fetcher = options.fetch ?? fetch;
    this.maxAttempts = Math.max(1, Math.min(5, options.maxAttempts ?? 3));
  }

  private async pause(attempt: number, header: string | null, status?: number, uncertain = false) {
    const delay = Math.max(500 * 2 ** attempt, retryAfterMs(header, this.clock.now()));
    if (delay > 60_000) throw new TmsError('TMS retry deferred', status, uncertain, delay);
    await this.clock.sleep(delay);
  }

  private async request(path: string, method: Method, body?: unknown, idempotencyKey?: string): Promise<unknown> {
    if (method === 'POST' && !idempotencyKey?.trim()) throw new Error('Idempotency key is required');
    const headers: Record<string, string> = { Authorization: `Bearer ${this.key}` };
    let payload: string | undefined;
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
      headers['Idempotency-Key'] = idempotencyKey!;
      payload = JSON.stringify(body ?? {});
    }
    let uncertain = false;
    const attempts = method === 'POST' ? 1 : this.maxAttempts;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (!this.dispatcher) await this.gate.acquire(this.key);
      let response: Response;
      try {
        const work = () => this.fetcher(`${baseUrl}${path}`, {
          method, headers, body: payload, redirect: 'error', signal: AbortSignal.timeout(10_000),
        });
        response = this.dispatcher ? await this.dispatcher.dispatch(this.key, work) : await work();
      } catch {
        uncertain ||= method === 'POST';
        if (attempt + 1 === attempts) throw new TmsError('TMS transport failed', undefined, uncertain);
        await this.pause(attempt, null, undefined, uncertain);
        continue;
      }
      if (response.ok) {
        if (response.status === 204) return null;
        try { return await response.json(); } catch {
          uncertain ||= method === 'POST';
          if (attempt + 1 === attempts) throw new TmsError('TMS response unreadable', response.status, uncertain);
          await this.pause(attempt, null, response.status, uncertain);
          continue;
        }
      }
      const status = response.status;
      const header = response.headers.get('retry-after');
      if (status === 429 || status === 503) this.gate.defer(this.key, Math.max(500 * 2 ** attempt, retryAfterMs(header, this.clock.now())));
      if (response.body) await response.body.cancel().catch(() => {});
      uncertain ||= method === 'POST' && status >= 500;
      if ((status !== 429 && status < 500) || attempt + 1 === attempts) {
        throw new TmsError('TMS request failed', status, uncertain, retryAfterMs(header, this.clock.now()));
      }
      await this.pause(attempt, header, status, uncertain);
    }
    throw new TmsError('TMS request failed');
  }

  async *openNdrPages(): AsyncGenerator<Record<string, unknown>> {
    let page = 1;
    for (;;) {
      const data = await this.request(`/v1/ndr?status=open&page=${page}&per_page=50`, 'GET');
      if (!data || typeof data !== 'object' || !('next_page' in data)) {
        throw new TmsError('Invalid TMS pagination response');
      }
      const next = (data as Record<string, unknown>).next_page;
      if (next !== null && (!Number.isInteger(next) || (next as number) <= page)) {
        throw new TmsError('Invalid TMS next page');
      }
      yield data as Record<string, unknown>;
      if (next === null) return;
      page = next as number;
    }
  }

  private shipmentPath(awb: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(awb)) throw new Error('Invalid AWB');
    return `/v1/shipments/${awb}`;
  }

  async getShipment(awb: string): Promise<unknown> {
    return this.request(this.shipmentPath(awb), 'GET');
  }

  async getNdr(awb: string): Promise<unknown> {
    this.shipmentPath(awb);
    return this.request(`/v1/ndr?awb=${encodeURIComponent(awb)}`, 'GET');
  }

  async getPincode(pincode: string): Promise<unknown> {
    if (!/^\d{6}$/.test(pincode)) throw new Error('Invalid pincode');
    return this.request(`/v1/pincodes/${pincode}`, 'GET');
  }

  // Invoke the coordinated claim *inside* the gate, immediately before one POST.
  // No transport retries here. Even a 2xx needs independent readback.
  async dispatchOnce(claim: () => Promise<{
    awb: string; action: Action; payload: Record<string, unknown>; idempotency_key: string
  } | null>): Promise<void> {
    const work = async () => {
      const op = await claim();
      if (!op) return new Response(null, { status: 204 });
      if (!op.idempotency_key || !['reattempt','address','payment-mode','rto','opt-out'].includes(op.action))
        throw new Error('Invalid operation');
      return this.fetcher(`${baseUrl}${this.shipmentPath(op.awb)}/${op.action}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json', 'Idempotency-Key': op.idempotency_key },
        body: JSON.stringify(op.payload),
      });
    };
    if (!this.dispatcher) await this.gate.acquire(this.key);
    const response = this.dispatcher ? await this.dispatcher.dispatch(this.key, work) : await work();
    if (!this.dispatcher && (response.status === 429 || response.status === 503)) {
      this.gate.defer(this.key, Math.max(500, retryAfterMs(response.headers.get('retry-after'), this.clock.now())));
    }
    await response.body?.cancel().catch(() => {});
  }

  async reattempt(awb: string, body: { date: string; slot: 'morning' | 'afternoon' | 'evening'; note: string }, key: string): Promise<unknown> {
    return this.request(`${this.shipmentPath(awb)}/reattempt`, 'POST', body, key);
  }

  async updateAddress(awb: string, body: { line1: string; landmark: string; city: string; pincode: string }, key: string): Promise<unknown> {
    return this.request(`${this.shipmentPath(awb)}/address`, 'POST', body, key);
  }

  async paymentMode(awb: string, key: string): Promise<unknown> {
    return this.request(`${this.shipmentPath(awb)}/payment-mode`, 'POST', { mode: 'prepaid' }, key);
  }

  async rto(awb: string, reason: string, key: string): Promise<unknown> {
    return this.request(`${this.shipmentPath(awb)}/rto`, 'POST', { reason }, key);
  }

  async optOut(awb: string, key: string): Promise<unknown> {
    return this.request(`${this.shipmentPath(awb)}/opt-out`, 'POST', {}, key);
  }
}
