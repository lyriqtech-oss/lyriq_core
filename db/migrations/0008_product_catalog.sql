BEGIN;

ALTER TABLE core.products
  ADD COLUMN category text NOT NULL DEFAULT 'platform' CHECK (category ~ '^[a-z][a-z0-9_-]{0,39}$'),
  ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object');

-- Catalog entries describe the ecosystem; only a separately reviewed release can
-- change a product to a commercially available state.
WITH catalog(slug, name, category) AS (VALUES
  ('lyriq-id', 'Lyriq ID', 'identity'),
  ('lyriq-one', 'Lyriq One', 'billing'),
  ('agent-center', 'Agent Center', 'agents'),
  ('agentos', 'AgentOS', 'agents'),
  ('agent-pay', 'Agent Pay', 'finance'),
  ('agent-store', 'Agent Store', 'agents'),
  ('model-hub', 'Model Hub', 'ai'),
  ('lyriq-trust', 'Lyriq Trust', 'security'),
  ('lyriq-protocol', 'Lyriq Protocol', 'infrastructure'),
  ('lyriq-shield', 'Lyriq Shield', 'security'),
  ('lyriq-code', 'Lyriq Code', 'developer'),
  ('lyriq-builder', 'Lyriq Builder', 'developer'),
  ('lyriq-workspace', 'Lyriq Workspace', 'productivity'),
  ('lyriq-office', 'Lyriq Office', 'productivity'),
  ('lyriq-drive', 'Lyriq Drive', 'storage'),
  ('lyriq-files', 'Lyriq Files', 'storage'),
  ('lyriq-academy', 'Lyriq Academy', 'education'),
  ('lyriq-forge', 'Lyriq Forge', 'developer'),
  ('lyriq-sandbox', 'Lyriq Sandbox', 'agents'),
  ('lyriq-arena', 'Lyriq Arena', 'agents'),
  ('lyriq-economy', 'Lyriq Economy', 'finance'),
  ('lyriq-reputation', 'Lyriq Reputation', 'agents'),
  ('lyriq-growth', 'Lyriq Growth', 'business'),
  ('lyriq-sense', 'Lyriq Sense', 'iot'),
  ('lyriq-terminal', 'Lyriq Terminal', 'developer'),
  ('voxa-chat', 'VOXA Chat', 'ai'),
  ('waterwolf', 'WaterWolf', 'browser'),
  ('schools-by-lyriq', 'Schools by Lyriq', 'education'),
  ('business-by-lyriq', 'Business by Lyriq', 'business')
)
INSERT INTO core.products(id, slug, name, category, state)
SELECT md5('lyriq-product:' || slug)::uuid, slug, name, category, 'planned'
FROM catalog
ON CONFLICT (slug) DO NOTHING;

INSERT INTO core.schema_migrations(version) VALUES ('0008_product_catalog');
COMMIT;
