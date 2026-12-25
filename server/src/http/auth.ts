import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';

export function matches(expected: string, candidate: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(expected), digest(candidate));
}

// One local principal per app. The server binds it to a tenant and capability.
// No cookies, query tokens, client-selected tenant, or default password.
export function bearer(secret: string): RequestHandler {
  if (typeof secret !== 'string' || !/^[!-~]{32,256}$/.test(secret)) throw new Error('Provide a strong access token');
  let windowEnd = 0;
  let count = 0;
  return (req,res,next) => {
    res.set({ 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer' });
    if (Date.now() >= windowEnd) {
      windowEnd = Date.now() + 60000;
      count = 0;
    }
    if (++count > 180) return res.status(429).set('Retry-After','60').end();
    if (!matches('Bearer ' + secret, req.get('authorization') ?? '')) return res.status(401).end();
    if (req.get('sec-fetch-site') === 'cross-site') return res.status(403).end();
    next();
  };
}

export type Principal = { id:string; token:string; role:'viewer'|'operator' };

export function deskAccess(input: string | Principal[]): RequestHandler {
  const accounts: Principal[] = typeof input === 'string' ? [{id:'local',token:input,role:'operator'}] : input;
  if (!accounts.length || new Set(accounts.map(p=>p.id)).size !== accounts.length ||
      new Set(accounts.map(p=>p.token)).size !== accounts.length) throw new Error('Invalid desk principals');
  const gates = accounts.map(p=>{
    if (typeof p.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(p.id) || !['viewer','operator'].includes(p.role)) throw new Error('Invalid principal');
    return bearer(p.token);
  });
  return (req,res,next) => {
    const header = req.get('authorization') ?? '';
    let index = -1;
    for (let i=0;i<accounts.length;i++) if (matches('Bearer '+accounts[i].token,header)) index=i;
    if (index<0) return res.status(401).end();
    const account = accounts[index];
    return gates[index](req,res,()=>{
      if (req.method !== 'GET' && account.role !== 'operator') return res.status(403).end();
      res.locals.actor = account.id;
      res.locals.role = account.role;
      next();
    });
  };
}
