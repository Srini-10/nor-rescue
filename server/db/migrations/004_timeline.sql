-- Internal audit metadata only; no message text or action payload.
ALTER TABLE conversations ADD CONSTRAINT conversations_tenant_id_id_key UNIQUE (tenant_id, id);
CREATE TABLE conversation_events (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL,
  conversation_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision >= 0),
  status text NOT NULL CHECK (status IN ('open', 'confirming', 'authorized', 'resolved', 'handoff', 'opted-out')),
  event_type text NOT NULL CHECK (event_type IN ('propose', 'confirm', 'stop', 'reminder', 'handoff', 'complete')),
  effect_type text CHECK (effect_type IN ('confirm', 'dispatch', 'opt-out', 'reminder', 'handoff', 'invalid')),
  action_kind text CHECK (action_kind IN ('reattempt', 'address', 'payment-mode', 'rto')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)
);
CREATE INDEX conversation_events_timeline ON conversation_events (tenant_id, conversation_id, id);
