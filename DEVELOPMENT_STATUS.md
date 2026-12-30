# Development status

Version: 0.2.0-alpha · Phase 2 in progress (hosted Edge deployment validated 2026-12-30)

| Component | State | Verification |
| --- | --- | --- |
| Supabase PostgreSQL schema | Hosted | Migrations 0001–0011 applied; migration 0011 returned success in the hosted SQL Editor; 29 catalog products have planned state, category and metadata |
| Core Edge API | Hosted | GET / returned 200; authenticated GET /v1/products returned 29 products and GET /v1/organizations returned 200 |
| Organizations | Hosted slice | Authenticated POST /v1/organizations returned 201; the test organization was listed again with owner role; membership and audit records were verified |
| Billing reads and checkout | Hosted code, partially configured | Test Stripe key saved; billing plan list is empty because no active prices are configured; checkout also awaits return origins |
| Stripe webhook | Hosted in Stripe sandbox | Destination active for subscription create/update/delete; signing secret and test API key saved in Supabase; unsigned call returned 400 Missing signature |
| Stripe event processing | Implemented | Signature verification, duplicate detection, subscription sync and entitlement activation/revocation; CI typecheck passed, real Stripe event test pending |
| NestJS API, invitations and console | Tested in CI, not hosted | Build and integration suite passed; only the Edge API slice is deployed |
| BYOK text generation | Hosted; authenticated Gemini generation passed before quota rollout | Migration 0009 applied with RLS, updated Edge function deployed, encryption secret configured; Gemini key save returned 200, generation with a deliberately invalid key reached Gemini and returned provider 400, deletion returned 204, and the credential list was empty afterwards. A real Gemini key also returned 200 with text `OK`; it was deleted and the final credential list was empty. |
| Product administration | Planned | No hosted implementation |

## Phase 2 deployment and verification

- The Edge API implements `POST /v1/organizations/:id/entitlements/check` for authenticated members; subscription-backed rights require an active or trialing subscription within its current period. Hosted testing returned `allowed: false` for `agent.create` without a plan. The NestJS entitlement query applies the same rule.
- Checkout and the webhook now require a Stripe `sk_test_` key. Checkout also requires an explicit `CORE_BILLING_RETURN_ORIGINS` allowlist.
- Added a subscription-state regression scenario to the tenant integration test and a committed pnpm lockfile; CI installs with `--frozen-lockfile`. GitHub Actions run 50714459144 passed Edge typechecks, application typecheck/build, Docker readiness, tenant isolation and all existing integration checks.
- Migration 0008 and both Edge Functions were published on 2026-12-23. The Core health route returned 200; an unsigned webhook request returned 400 `Missing signature`. A signed Stripe event and payment remain untested.
- Migration `0008_product_catalog.sql` registered 29 planned products with category and metadata. Authenticated `GET /v1/products` returned all 29. The Edge API contract is versioned in `docs/openapi/core-v1.yaml`.
- The private `@lyriq/sdk` package now wraps implemented catalog, organization, entitlement and test billing routes with Supabase Auth bearer tokens. It includes fail-closed entitlement behavior, tests and an Agent Center example. CI run 51424573242 passed at commit `8e0b419`. The package is not published.

## Blocking work and risk

- Define product billing return origins and recurring test Stripe prices, then verify a signed Checkout/webhook cycle in test mode. `CORE_BILLING_RETURN_ORIGINS` is intentionally unset until product URLs exist.
- Hosted Auth, catalog, organization creation and denied entitlement were exercised with a confirmed test user. The default Auth Site URL is still `http://localhost:3000`; invitations confirm users, but the final browser redirect fails until a real application callback is configured.
- Plans, bundles, AI Gateway, monetary BYOK controls, SDK publishing, queues, full admin console, and Agent Center integration remain incomplete. Do not treat the Core as commercially ready.
- BYOK migration 0009 and Edge code were published on 2026-12-23. `BYOK_ENCRYPTION_KEY` was configured in Supabase secrets; the hosted function returned 200 on its health route afterwards. An authenticated Gemini smoke test covered credential save, provider forwarding, and deletion with a disposable invalid key; no credential remains from the test. A temporary real Gemini key returned 200 with text `OK` and was deleted afterward; no provider credential remains from the tests. Preserve a separate secure backup of the root encryption key before storing persistent real credentials. Text generation now has a default 25-request daily organization limit and per-request size limits, but has no monetary spend cap or service identities yet. Do not use it for customer traffic until those controls and provider-specific hosted tests are complete.

The sandbox webhook destination and two Stripe test secrets are configured in Supabase. Configure `CORE_BILLING_RETURN_ORIGINS` for approved product billing URLs and register recurring Stripe Price IDs in `core.billing_prices`. No product prices or paying customers exist; one confirmed Auth test user and a test organization exist; an end-to-end checkout and signed event delivery remain unverified. Stripe live account activation is still incomplete. Do not switch to live Stripe credentials before test-mode payment, cancellation, retries and tenant isolation have been verified.

Latest Core validation workflow passed at `d0fa8d8`: https://github.com/lyriqtech-oss/lyriq_core/actions/runs/51830172711

Deployment instructions and endpoint contract: [docs/supabase-edge.md](docs/supabase-edge.md).

## 2026-12-25 — hosted inspection and return-origin hardening

The signed-in Supabase SQL Editor showed nine recorded migrations through `0009_byok_credentials`; the Edge Functions page listed `lyriq-core-api` and `stripe-webhook`. A direct browser request without an authorization header received `UNAUTHORIZED_NO_AUTH_HEADER` from the Supabase gateway, so this was not an application health check. The dashboard test panel was subsequently usable after deployment. No migration, secret or price was changed during this inspection.

The branch now validates `CORE_BILLING_RETURN_ORIGINS` with the same exact-origin HTTPS policy used by browser CORS, permitting HTTP only for localhost/127.0.0.1. Tests cover decorated URLs and insecure schemes. The Edge Function update was published from commit `326778aa52bf1410b33ab11dba48db4f7f666e12` on 2026-12-25. Supabase reported a successful update, and its dashboard test panel returned HTTP 200 with `{ "status": "ok" }` for `GET /`. The latest branch CI checks succeeded. Authenticated browser billing and signed Stripe Checkout remain unverified. Billing return origins and active test prices remain unconfigured; no checkout was run.

## 2026-12-25 — subscription duplicate guard

A read-only hosted SQL query returned zero rows in each of `core.billing_prices`, `core.subscriptions`, and `core.billing_events`. The Checkout handler now rejects a new session with HTTP 409 if the same organization already has an incomplete, trialing, active, past-due, unpaid, or paused subscription for the selected product; existing subscriptions should be managed in the Stripe customer portal. Commit `ca519e8` passed Core validation workflow 51827238735, was published to the hosted Edge Function, and the Supabase test panel returned HTTP 200 with `{ "status": "ok" }` for `GET /`. This does not eliminate concurrent unpaid Checkout sessions before Stripe creates a subscription; a durable session reservation and an end-to-end duplicate-payment test remain necessary. No payment or signed webhook was exercised.

## 2026-12-25 — durable Checkout reservation

Migration `0010_checkout_reservations.sql` creates a private RLS-protected reservation keyed by organization and product. The Edge API reserves the product before creating a Stripe Checkout session; a different concurrent attempt returns 409, while a retry with the same idempotency key can reuse a stored Checkout URL. A reservation expires after 26 hours. If the Stripe call fails after reservation, the attempt remains blocked until expiry because the outcome can be uncertain; operational recovery and Stripe session reconciliation are still needed.

CI run 51828670754 passed migration application, Edge typechecks/tests and the existing integration suite at commit `bfdf5a5`. The migration was applied to hosted Supabase and verified in `core.schema_migrations` with RLS enabled. A transaction inserted two reservations for the same organization/product; the second was ignored by the primary-key conflict and `ROLLBACK` left zero rows. The Edge API was deployed from `bfdf5a5` and returned HTTP 200 with `{ "status": "ok" }` from the dashboard test. No real Checkout session, payment or signed webhook has been tested because there are still no test prices or configured return origins. A narrow race between a subscription webhook and a new Checkout request remains to be tested and closed before commercial use.

## 2026-12-30 — BYOK request limits deployed

Migration `0011_byok_usage_limits.sql` was applied in the hosted Supabase SQL Editor, which returned `Success. No rows returned`. The `lyriq-core-api` Edge Function was deployed from commit `130dc4ae3b016f0babecaf2d3564869a05aa3968`; Supabase confirmed the update and its test panel returned HTTP 200 with `{ "status": "ok" }`. CI run 52838616438 passed migration, Edge, SDK and integration checks before deployment. The new organization policy defaults to 25 generation requests per UTC day, 8,000 input characters and 1,024 output tokens; owners and admins can change these values within the bounded ranges documented in `docs/supabase-edge.md`. Atomic reservations count provider failures. Authenticated hosted policy reads and a 429 limit test remain to be performed. No provider credential was re-added for this rollout.

For an Agent Center pilot, `lyriq_agents_os` is the current application repository; `agent-os` is an older visual AgentOS prototype. Agent Center must share or securely bridge Core user identity and map each workspace to a Core organization before entitlement or BYOK calls can be enforced. Do not send provider keys through the existing Agent Center key-storage routes in production; migrate those flows to the Core vault first.
