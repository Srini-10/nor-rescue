-- Internal state only. Apply tenant authorization and PII controls at the app boundary.
CREATE TABLE conversations (
  id uuid PRIMARY KEY,
  tenant_id text NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 128),
  awb text NOT NULL CHECK (length(awb) BETWEEN 1 AND 128),
  state jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object' AND pg_column_size(state) <= 16384),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, awb)
);
