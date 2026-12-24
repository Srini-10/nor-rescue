# Architecture

Status: proposed. The repository contains discovery notes only; the application and checks below are not yet implemented.

## Shape
One TypeScript Node service owns HTTP routes, conversation state, TMS access and scheduled jobs. A React/Vite desk uses the service API. PostgreSQL holds durable state. This avoids a separate queue service while keeping retries and operator handover visible.

```
Customer / evaluator -> conversation routes -> decision and validation -> TMS adapter
Operator UI ----------------------> API -----------> PostgreSQL <------ jobs and polling
```

The TMS remains the source of truth for shipment status. Webhooks may accelerate discovery but polling and reconciliation cover dropped events. Operators see a timeline rather than an inferred success.

## State and writes
Persist a tenant-scoped NDR/shipment reference, conversation, ordered messages, proposed outcome, confirmed action, write attempt and timeline events. Jobs have a due time, state, retry count and lease. Unique constraints prevent duplicate ingestion and concurrent active conversations for the same tenant and NDR. Exact fields and retention rules will be finalized with migrations.

Validate a proposed outcome server-side and require confirmation before a normal write. Persist the action and its idempotency key before calling the TMS. Reuse that key after timeout or a lost response; reconcile before displaying success. A failed or uncertain write stays visible for retry or operator review. STOP is a separate immediate opt-out path and suppresses future messages.

## Boundaries
Keep the TMS key server-side, never in browser state, logs or the repository. Scope every query and action to the tenant. Use a secret store or encryption at rest for any key that must survive a restart; do not invent a shared default credential. Authenticate and authorize the desk and protect state-changing requests.

The model may suggest a structured intent but cannot authorize writes. Redact phone numbers and addresses before model calls and logs; validate all output and enforce policy in code. Use a deterministic fallback or handoff on invalid output. Keep customer text and operational data access controlled and define retention before using real data.

## Evaluator contract
Behind a deployment flag, POST /api/eval/conversations accepts {"awb","tms_api_key"} and returns {"conversation_id","messages":[{"text"}]}. POST /api/eval/conversations/{id}/messages accepts {"text"} and returns {"messages":[{"text"}]} after processing, including any TMS writeback. Tests must check actual TMS state, not only the returned text.

## Trade-offs and checks
Node, Express, pg and Zod keep one runtime and explicit validation; React/Vite provides a small desk UI. Vitest and Playwright cover unit/integration and browser flows. A single service is simpler to deploy, but job leasing and rate limiting must remain correct across restarts or multiple instances. A free host that sleeps is not evidence of the 30-minute target.

Gate each phase with review and tests: pagination and 429/5xx backoff; lost write response and idempotency; multilingual outcomes, confirmation, STOP, reminder and handoff; tenant isolation and PII redaction; UI filters and takeover; and an incognito live check. Record actual results and remaining gaps rather than marking planned checks as passed.