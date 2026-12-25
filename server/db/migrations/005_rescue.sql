-- No inbound free text, credentials or full addresses in activity records.
ALTER TABLE conversations
  ADD COLUMN reason text CHECK (reason IN ('ADDRESS_ISSUE','COD_NOT_READY','CUSTOMER_NOT_REACHABLE','FUTURE_DELIVERY_REQUESTED','CUSTOMER_REFUSED')),
  ADD COLUMN language text CHECK (language IN ('en','hinglish','hi','ta')),
  ADD COLUMN city text,
  ADD COLUMN offered_revision integer,
  ADD COLUMN opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ADD COLUMN due_at timestamptz,
  ADD COLUMN operator_owned boolean NOT NULL DEFAULT false;

CREATE INDEX conversations_queue ON conversations (tenant_id, updated_at DESC);
CREATE INDEX conversations_due ON conversations (tenant_id, due_at) WHERE due_at IS NOT NULL;
CREATE INDEX writes_by_shipment ON confirmed_write_operations (tenant_id, awb);

CREATE TABLE rescue_activity (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL,
  conversation_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('customer','assistant','operator','tms')),
  kind text NOT NULL CHECK (kind IN ('opening','confirm','reject','stop','handoff','clarify',
    'reminder','takeover','confirmed','review','invalid','propose','unknown',
    'pending','in_flight','succeeded','failed','uncertain')),
  action text CHECK (action IN ('reattempt','rto','address','payment-mode','opt-out')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)
);
CREATE INDEX activity_timeline ON rescue_activity (tenant_id, conversation_id, id);

-- Also captures STOP cancellation and lease expiry outside the normal worker.
CREATE FUNCTION record_write_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.state IS DISTINCT FROM OLD.state THEN
    INSERT INTO rescue_activity (tenant_id, conversation_id, source, kind, action)
    SELECT tenant_id, id, 'tms', NEW.state, NEW.action FROM conversations
    WHERE tenant_id = NEW.tenant_id AND awb = NEW.awb
      AND id::text = split_part(NEW.decision_id, ':', 1);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER write_change AFTER INSERT OR UPDATE OF state ON confirmed_write_operations
  FOR EACH ROW EXECUTE FUNCTION record_write_change();
