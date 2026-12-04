-- StrideBanking Payment Initiation Pattern Schema (PostgreSQL 16+)
-- Follows DATABASE.md conventions: NUMERIC(19, 4), TIMESTAMPTZ, no ENUMs.

CREATE TABLE IF NOT EXISTS users_table (
  id UUID PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_batches_table (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users_table(id) ON DELETE CASCADE,
  external_batch_id TEXT,
  batch_name TEXT NOT NULL,
  destination TEXT NOT NULL,
  creditor_name TEXT NOT NULL,
  amount NUMERIC(19, 4) NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EGP',
  rail TEXT NOT NULL DEFAULT 'INSTAPAY',
  status TEXT NOT NULL DEFAULT 'INITIATED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_events_table (
  id UUID PRIMARY KEY,
  webhook_code TEXT NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
