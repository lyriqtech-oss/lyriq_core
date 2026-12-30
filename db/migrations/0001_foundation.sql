BEGIN;
CREATE SCHEMA IF NOT EXISTS core;
CREATE TABLE IF NOT EXISTS core.schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO core.schema_migrations(version) VALUES ('0001_foundation') ON CONFLICT DO NOTHING;
COMMIT;
