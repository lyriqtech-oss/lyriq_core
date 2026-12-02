BEGIN;
CREATE TABLE core.organization_invitations (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('admin', 'manager', 'developer', 'member', 'viewer', 'billing_manager', 'security_auditor')),
  created_by uuid NOT NULL REFERENCES core.user_references(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_by uuid REFERENCES core.user_references(id),
  accepted_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at > created_at),
  CHECK ((accepted_by IS NULL) = (accepted_at IS NULL))
);
CREATE INDEX organization_invitations_org_idx ON core.organization_invitations(organization_id, created_at DESC);
REVOKE ALL ON core.organization_invitations FROM PUBLIC;
INSERT INTO core.schema_migrations(version) VALUES ('0003_organization_invitations');
COMMIT;
