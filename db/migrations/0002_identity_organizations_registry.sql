BEGIN;

CREATE TABLE core.user_references (
  id uuid PRIMARY KEY,
  identity_issuer text NOT NULL,
  identity_subject text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (identity_issuer, identity_subject)
);

CREATE TABLE core.organizations (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  kind text NOT NULL CHECK (kind IN ('personal', 'team', 'business', 'education', 'enterprise')),
  owner_id uuid NOT NULL REFERENCES core.user_references(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE TABLE core.organization_members (
  organization_id uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES core.user_references(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'manager', 'developer', 'member', 'viewer', 'billing_manager', 'security_auditor')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX organization_members_user_idx ON core.organization_members(user_id);

CREATE TABLE core.products (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'planned' CHECK (state IN ('planned', 'development', 'alpha', 'beta', 'production', 'maintenance', 'deprecated', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.plan_versions (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES core.products(id),
  code text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  features jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(features) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, code, version)
);

CREATE TABLE core.entitlements (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  product_id uuid NOT NULL REFERENCES core.products(id),
  plan_version_id uuid NOT NULL REFERENCES core.plan_versions(id),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz,
  CHECK (valid_until IS NULL OR valid_until > valid_from)
);
CREATE INDEX entitlements_org_product_idx ON core.entitlements(organization_id, product_id);

CREATE TABLE core.audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid REFERENCES core.organizations(id),
  actor_id uuid REFERENCES core.user_references(id),
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text,
  outcome text NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_org_time_idx ON core.audit_logs(organization_id, occurred_at DESC);

-- Supabase's generated Data API should not expose these tables directly.
-- The Core API uses a dedicated least-privilege database role instead.
REVOKE ALL ON SCHEMA core FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA core FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA core REVOKE ALL ON TABLES FROM PUBLIC;

INSERT INTO core.schema_migrations(version) VALUES ('0002_identity_organizations_registry');
COMMIT;
