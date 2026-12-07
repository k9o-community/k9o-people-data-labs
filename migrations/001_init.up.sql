-- people-data-labs: initial schema
-- Schema: k9o_<proj_id>_ext_people_data_labs

-- Person lookups are cached only when the request carried an email (stored lower-cased in `email`).
-- Company lookups are cached with email NULL.
CREATE TABLE IF NOT EXISTS pdl_enrichments (
  cache_key   TEXT        NOT NULL PRIMARY KEY,
  email       TEXT,
  result      JSONB       NOT NULL,
  cached_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pdl_enrichments_expires ON pdl_enrichments (expires_at);

CREATE TABLE IF NOT EXISTS pdl_sync_state (
  id                  TEXT        NOT NULL PRIMARY KEY DEFAULT 'singleton',
  installed_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  api_call_count      BIGINT      NOT NULL DEFAULT 0,
  last_api_call       TIMESTAMPTZ,
  credit_balance      BIGINT,
  balance_updated_at  TIMESTAMPTZ
);
