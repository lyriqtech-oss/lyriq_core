BEGIN;

-- One live Checkout attempt per organization and product. No client Data API access.
CREATE TABLE core.checkout_reservations (
  organization_id uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES core.products(id),
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{16,100}$'),
  return_origin text NOT NULL,
  checkout_url text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, product_id)
);
CREATE INDEX checkout_reservations_expiry_idx ON core.checkout_reservations(expires_at);
ALTER TABLE core.checkout_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON core.checkout_reservations FROM PUBLIC;

INSERT INTO core.schema_migrations(version) VALUES ('0010_checkout_reservations');
COMMIT;
