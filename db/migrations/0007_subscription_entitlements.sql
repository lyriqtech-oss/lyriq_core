BEGIN;
ALTER TABLE core.entitlements
  ADD COLUMN subscription_id uuid UNIQUE REFERENCES core.subscriptions(id);
INSERT INTO core.schema_migrations(version) VALUES ('0007_subscription_entitlements');
COMMIT;

