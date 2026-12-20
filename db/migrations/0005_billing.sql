BEGIN;

CREATE TABLE core.billing_prices (
  id uuid PRIMARY KEY,
  plan_version_id uuid NOT NULL REFERENCES core.plan_versions(id),
  provider text NOT NULL CHECK (provider IN ('stripe')),
  provider_price_id text NOT NULL UNIQUE,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  unit_amount bigint NOT NULL CHECK (unit_amount >= 0),
  interval text NOT NULL CHECK (interval IN ('month', 'year')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.billing_customers (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL UNIQUE REFERENCES core.organizations(id),
  provider text NOT NULL CHECK (provider IN ('stripe')),
  provider_customer_id text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.subscriptions (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  billing_price_id uuid NOT NULL REFERENCES core.billing_prices(id),
  provider_subscription_id text NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN (
    'incomplete', 'incomplete_expired', 'trialing', 'active',
    'past_due', 'canceled', 'unpaid', 'paused'
  )),
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscriptions_org_idx ON core.subscriptions(organization_id, created_at DESC);

CREATE TABLE core.billing_events (
  provider text NOT NULL CHECK (provider IN ('stripe')),
  provider_event_id text NOT NULL,
  event_type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  PRIMARY KEY (provider, provider_event_id)
);

-- The Core API is the sole billing data access path. No client-side Data API grants.
REVOKE ALL ON ALL TABLES IN SCHEMA core FROM PUBLIC;
ALTER TABLE core.billing_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.billing_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.billing_events ENABLE ROW LEVEL SECURITY;

INSERT INTO core.schema_migrations(version) VALUES ('0005_billing');
COMMIT;

