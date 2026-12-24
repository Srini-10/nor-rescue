import express from 'express';
import type { ErrorRequestHandler } from 'express';
import { z } from 'zod';
const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu);
const message = z.strictObject({ text: z.string().min(1).max(2000) });
const startBody = z.strictObject({
  awb: z.string().regex(/^[a-z0-9_-]{1,128}$/iu),
  tms_api_key: z.string().min(1).max(1024).refine(value => /^[!-~]+$/u.test(value)),
});
const startResult = z.strictObject({ conversation_id: id, messages: z.array(message).max(10) });
const turnResult = z.strictObject({ messages: z.array(message).max(10) });
export type EvalService = {
  start(input: { awb: string; tms_api_key: string }): Promise<unknown>;
  turn(conversationId: string, text: string): Promise<unknown>;
};
// Contract seam only. No listener or real service is included. Never expose
// this route publicly until authentication, tenant isolation, secret storage,
// request rate limiting and safe writeback are implemented and reviewed.
// A turn must resolve only after its writeback outcome is known or safely handed off.
export function createEvalApp(enabled: boolean, service: EvalService) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff'); next(); });
  if (enabled !== true) {
    app.use((_req, res) => { res.sendStatus(404); });
    return app;
  }
  app.use(express.json({ limit: '16kb', strict: true }));
  app.post('/api/eval/conversations', async (req, res) => {
    const input = startBody.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'invalid request' });
    try {
      const output = startResult.safeParse(await service.start(input.data));
      if (!output.success) return res.status(503).json({ error: 'unavailable' });
      return res.json(output.data);
    } catch {
      return res.status(503).json({ error: 'unavailable' });
    }
  });
  app.post('/api/eval/conversations/:id/messages', async (req, res) => {
    const conversation = id.safeParse(req.params.id);
    const input = message.safeParse(req.body);
    if (!conversation.success || !input.success) return res.status(400).json({ error: 'invalid request' });
    try {
      const output = turnResult.safeParse(await service.turn(conversation.data, input.data.text));
      if (!output.success) return res.status(503).json({ error: 'unavailable' });
      return res.json(output.data);
    } catch {
      return res.status(503).json({ error: 'unavailable' });
    }
  });
  app.use((_req, res) => { res.status(404).json({ error: 'not found' }); });
  const errors: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    const tooLarge = typeof error === 'object' && error !== null && 'type' in error && error.type === 'entity.too.large';
    res.status(tooLarge ? 413 : 400).json({ error: 'invalid request' });
  };
  app.use(errors);
  return app;
}
