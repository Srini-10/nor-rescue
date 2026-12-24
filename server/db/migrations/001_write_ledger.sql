-- Internal ledger only: caller must verify confirmation, tenant and payload before insert.
CREATE TABLE confirmed_write_operations (
  id uuid PRIMARY KEY,
  tenant_id text NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 128),
  decision_id text NOT NULL CHECK (length(decision_id) BETWEEN 1 AND 128),
  awb text NOT NULL CHECK (length(awb) BETWEEN 1 AND 128),
  action text NOT NULL CHECK (action IN ('reattempt', 'address', 'payment-mode', 'rto', 'opt-out')),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 16384),
  idempotency_key uuid NOT NULL UNIQUE,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'in_flight', 'uncertain', 'succeeded', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_token uuid,
  lease_until timestamptz,
  last_error_code text CHECK (last_error_code IN ('transport', 'upstream', 'expired', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, decision_id),
  CHECK ((state = 'in_flight' AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
      OR (state <> 'in_flight' AND lease_token IS NULL AND lease_until IS NULL))
);
CREATE INDEX confirmed_write_operations_recovery ON confirmed_write_operations (lease_until) WHERE state = 'in_flight';
