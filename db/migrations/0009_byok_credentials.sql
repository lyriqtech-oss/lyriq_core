BEGIN;

CREATE TABLE core.byok_credentials (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider ~ '^[a-z][a-z0-9-]{1,39}$'),
  ciphertext bytea NOT NULL CHECK (octet_length(ciphertext) BETWEEN 17 AND 8192),
  nonce bytea NOT NULL CHECK (octet_length(nonce) = 12),
  key_version integer NOT NULL DEFAULT 1 CHECK (key_version > 0),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{12}$'),
  created_by uuid NOT NULL REFERENCES core.user_references(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  rotated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, provider)
);
CREATE INDEX byok_credentials_org_idx ON core.byok_credentials(organization_id);
ALTER TABLE core.byok_credentials ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON core.byok_credentials FROM PUBLIC;

INSERT INTO core.schema_migrations(version) VALUES ('0009_byok_credentials');
COMMIT;
