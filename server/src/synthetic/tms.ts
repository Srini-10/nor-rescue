import type { Context } from '../db/conversation-store.ts';

export type Fixture = Context & { awb: string; opted_out?: boolean };
type Receipt = { idempotency_key: string; action: string; payload: unknown; outcome: 'applied' | 'rejected' };

// Owns its own shipment state. No network fallback, even for unknown paths.
export function syntheticTms(key: string, fixtures: Fixture[]) {
  const shipments = new Map(fixtures.map(row => [row.awb, {
    ...row, opted_out: row.opted_out ?? false, status:'open', receipts: [] as Receipt[],
  }]));
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    if (headers.get('authorization') !== 'Bearer ' + key) return new Response(null,{status:401});
    const [,version,resource,code,action] = url.pathname.split('/');
    if (version !== 'v1') return new Response(null,{status:404});
    if (init?.method === 'GET' && resource === 'ndr') {
      if (url.searchParams.get('status') === 'open') {
        const page = Number(url.searchParams.get('page'));
        const open = [...shipments.values()].filter(s => s.status === 'open' && !s.opted_out);
        return Response.json({data:open.slice((page-1)*50,page*50),next_page:page*50<open.length ? page+1 : null});
      }
      const row = shipments.get(url.searchParams.get('awb') ?? '');
      return Response.json({ data:row ? [row] : [], next_page:null });
    }
    if (init?.method === 'GET' && resource === 'pincodes') {
      return Response.json({pincode:code, serviceable:code === '560001'});
    }
    const shipment = shipments.get(code);
    if (!shipment || resource !== 'shipments') return new Response(null,{status:404});
    if (init?.method === 'GET') return Response.json(shipment);
    const token = headers.get('idempotency-key');
    if (!token || !action || init?.method !== 'POST') return new Response(null,{status:400});
    if (!shipment.receipts.some(r => r.idempotency_key === token)) {
      const payload = JSON.parse(String(init.body));
      const outcome = shipment.opted_out && action !== 'opt-out' ? 'rejected' : 'applied';
      shipment.receipts.push({idempotency_key:token, action, payload, outcome});
      if (action === 'opt-out') shipment.opted_out = true;
      else if (outcome === 'applied') shipment.status = action;
    }
    return Response.json({accepted:true});
  };
  return { transport, shipments };
}
