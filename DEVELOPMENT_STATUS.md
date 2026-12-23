# Development status

Version: 0.2.0-alpha · Phase 2 in progress (source version; hosted deployment remains on prior revision)

| Component | State | Verification |
| --- | --- | --- |
| Supabase PostgreSQL schema | Hosted | Migrations 0001–0007 applied; billing migration 0005 and subsequent migration batches returned success in SQL Editor |
| Core Edge API | Hosted | GET / returned 200 after billing deployment; unauthenticated request returned 401 in earlier smoke test |
| Organizations | Hosted slice | GET/POST organization routes; authenticated end-to-end user flow still untested because Auth has no users |
| Billing reads and checkout | Hosted code, partially configured | Test Stripe key saved; catalog returns price_id; return origins and catalog prices not configured |
| Stripe webhook | Hosted in Stripe sandbox | Destination active for subscription create/update/delete; signing secret and test API key saved in Supabase; unsigned call returned 400 Missing signature |
| Stripe event processing | Implemented | Signature verification, duplicate detection, subscription sync and entitlement activation/revocation; CI typecheck passed, real Stripe event test pending |
| NestJS API, invitations and console | Tested in CI, not hosted | Build and integration suite passed; only the Edge API slice is deployed |
| BYOK and product administration | Planned | No hosted implementation |

## Phase 2 changes pending deployment

- The Edge API now implements `POST /v1/organizations/:id/entitlements/check` for authenticated members; subscription-backed rights require an active or trialing subscription within its current period. The NestJS entitlement query applies the same rule. A failed check returns `allowed: false`.
- Checkout and the webhook now require a Stripe `sk_test_` key. Checkout also requires an explicit `CORE_BILLING_RETURN_ORIGINS` allowlist.
- Added a subscription-state regression scenario to the tenant integration test and a committed pnpm lockfile; CI installs with `--frozen-lockfile`. GitHub Actions run 50714459144 passed Edge typechecks, application typecheck/build, Docker readiness, tenant isolation and all existing integration checks.
- These changes are source changes only. No Phase 2 Edge deployment or Stripe end-to-end payment was verified yet.
- An additive migration `0008_product_catalog.sql` registers the 29 requested products in the planned state and adds category and metadata. The Edge and NestJS registries expose them. The Edge API contract is versioned in `docs/openapi/core-v1.yaml`. These additions await CI and hosted migration/deployment.
- The private `@lyriq/sdk` package now wraps implemented catalog, organization, entitlement and test billing routes with Supabase Auth bearer tokens. It includes fail-closed entitlement behavior, tests and an Agent Center example. It remains unvalidated until the next CI run and is not published.

## Blocking work and risk

- Configure official return origins and test Stripe prices, then verify an actual Supabase Auth login and signed Checkout/webhook cycle in test mode.
- Hosted Edge authorization and entitlements have not been exercised end to end. A local typecheck attempt was blocked by package registry DNS failures in this execution environment; GitHub CI validated the patch.
- Plans, bundles, AI Gateway, BYOK, SDK, queues, full admin console, and Agent Center integration remain incomplete. Do not treat the Core as commercially ready.

The sandbox webhook destination and two Stripe test secrets are configured in Supabase. Configure `CORE_BILLING_RETURN_ORIGINS` for approved product billing URLs and register recurring Stripe Price IDs in `core.billing_prices`. No product prices, Auth test users, or paying customers exist; an end-to-end checkout and signed event delivery remain unverified. Stripe live account activation is still incomplete. Do not switch to live Stripe credentials before test-mode payment, cancellation, retries and tenant isolation have been verified.

Latest Core validation workflow passed: https://github.com/lyriqtech-oss/lyriq_core/actions/runs/50715233004

Deployment instructions and endpoint contract: [docs/supabase-edge.md](docs/supabase-edge.md).
