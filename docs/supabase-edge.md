# Hosted Lyriq Core API

The Supabase Edge Function at `supabase/functions/lyriq-core-api/index.ts` is the hosted entry point. It uses Supabase's injected `SUPABASE_DB_URL`, `SUPABASE_URL` and publishable key dictionary. It requires a valid Supabase user token for organization routes and performs membership checks in SQL. No database password is stored in source.

The first vertical slice supports `GET /health/live`, `GET /health/ready`, `GET /v1/organizations` and `POST /v1/organizations` under `/functions/v1/lyriq-core-api`. Other NestJS routes are not yet available through the Edge Function. JWT verification at the gateway stays enabled; protected routes additionally resolve the user through Supabase Auth.

Billing groundwork in migration `0005_billing.sql` records provider prices, one Stripe customer per organization, subscription state, and deduplicated Stripe event IDs. After applying that migration, authenticated users may read `GET /v1/billing/plans`; organization owners, admins, and billing managers may read `GET /v1/organizations/{id}/billing/subscriptions`. These routes do not create checkouts or grant entitlements. Until Stripe test credentials, signed webhook handling, product prices and status-to-entitlement policy are configured, the catalog remains empty and no payment is taken. Never write a subscription or entitlement from a browser request.

Deploy the function through the Supabase Dashboard editor or with `supabase functions deploy lyriq-core-api --project-ref qttllbedjynshqvbgozj`. This command requires an authenticated Supabase CLI session. Check the function logs and invoke it using a real user access token. Create one test organization and list it again to verify Auth, database writes, audit, and tenant filtering. Do not publish the NestJS status console as an admin interface.

