ALTER TABLE conversations ADD COLUMN owner_id text,
  ADD COLUMN ndr_started_at timestamptz,
  ADD COLUMN contacted_at timestamptz,
  ADD COLUMN resolved_at timestamptz,
  ADD COLUMN delivery_outcome text CHECK (delivery_outcome IN ('delivered','returned')),
  ADD COLUMN cost_paise integer CHECK (cost_paise >= 0),
  ADD COLUMN incident_id text;
ALTER TABLE rescue_activity ADD COLUMN actor_id text;
CREATE INDEX conversations_reporting ON conversations(tenant_id,ndr_started_at);

-- The head is locked before opening a new incident or applying a shipment-wide STOP.
CREATE TABLE shipment_heads (
  tenant_id text NOT NULL, awb text NOT NULL, current_id uuid,
  PRIMARY KEY (tenant_id,awb),
  FOREIGN KEY (tenant_id,current_id) REFERENCES conversations(tenant_id,id)
);
INSERT INTO shipment_heads SELECT tenant_id,awb,id FROM conversations;
ALTER TABLE conversations DROP CONSTRAINT conversations_tenant_id_awb_key;
CREATE UNIQUE INDEX incident_once ON conversations(tenant_id,awb,COALESCE(incident_id,''));
CREATE UNIQUE INDEX shipment_active ON conversations(tenant_id,awb) WHERE state->>'status'<>'resolved';

-- This is the destination for the offline channel. No raw message bodies.
CREATE TABLE synthetic_inbox (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL,
  conversation_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('assistant','operator')),
  template text NOT NULL CHECK (template IN ('opening','reminder','handoff','clarify','review')),
  actor_id text,
  delivered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id,conversation_id) REFERENCES conversations(tenant_id,id),
  UNIQUE (tenant_id,conversation_id,source,template)
);
ALTER TABLE conversation_events DROP CONSTRAINT conversation_events_event_type_check;
ALTER TABLE conversation_events ADD CONSTRAINT conversation_events_event_type_check
  CHECK (event_type IN ('propose','confirm','stop','reminder','handoff','complete','details'));
