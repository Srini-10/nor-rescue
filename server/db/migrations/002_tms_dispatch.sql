-- HMAC digests only; all callers sharing a key must use the same secret and database.
CREATE TABLE tms_dispatch_state (
  key_hash text PRIMARY KEY CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  not_before timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
