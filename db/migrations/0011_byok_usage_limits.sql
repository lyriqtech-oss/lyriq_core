BEGIN;

-- Limits belong to an organization and are enforced only by the Core API.
CREATE TABLE core.byok_policies (
  organization_id uuid PRIMARY KEY REFERENCES core.organizations(id) ON DELETE CASCADE,
  daily_request_limit integer NOT NULL DEFAULT 25 CHECK (daily_request_limit BETWEEN 0 AND 1000),
  max_input_chars integer NOT NULL DEFAULT 8000 CHECK (max_input_chars BETWEEN 1 AND 32000),
  max_output_tokens integer NOT NULL DEFAULT 1024 CHECK (max_output_tokens BETWEEN 1 AND 4096),
  updated_by uuid NOT NULL REFERENCES core.user_references(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.byok_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON core.byok_policies FROM PUBLIC;

-- The insert/upsert in the Edge API atomically reserves one request before
-- contacting the provider. Failed provider calls still consume a request.
CREATE TABLE core.byok_daily_usage (
  organization_id uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  usage_day date NOT NULL,
  requests integer NOT NULL DEFAULT 0 CHECK (requests BETWEEN 0 AND 1000),
  PRIMARY KEY (organization_id, usage_day)
);
CREATE INDEX byok_daily_usage_day_idx ON core.byok_daily_usage(usage_day);
ALTER TABLE core.byok_daily_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON core.byok_daily_usage FROM PUBLIC;

INSERT INTO core.schema_migrations(version) VALUES ('0011_byok_usage_limits');
COMMIT;
