BEGIN;
ALTER TABLE core.subscriptions ADD COLUMN last_event_created bigint NOT NULL DEFAULT 0;
INSERT INTO core.schema_migrations(version) VALUES ('0006_billing_event_order');
COMMIT;

