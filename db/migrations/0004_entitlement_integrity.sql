BEGIN;

-- Existing rows must be repaired explicitly if they reference a plan from another product.
ALTER TABLE core.plan_versions
  ADD CONSTRAINT plan_versions_id_product_unique UNIQUE (id, product_id);

ALTER TABLE core.entitlements
  ADD CONSTRAINT entitlements_plan_product_fk
  FOREIGN KEY (plan_version_id, product_id)
  REFERENCES core.plan_versions (id, product_id);

INSERT INTO core.schema_migrations(version) VALUES ('0004_entitlement_integrity');
COMMIT;
