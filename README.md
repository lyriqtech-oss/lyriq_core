# Lyriq Core

Version 0.2.0-alpha (development). The Supabase Edge API currently hosts only a subset of Core. See [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) for deployed and tested status. This release is not commercially ready. Authenticated catalog, organization creation, and denied entitlement were verified on the hosted Edge API.

## Hosted API

The Edge Function `lyriq-core-api` has health, organization and billing routes. The hosted API provides `POST /v1/organizations/:id/entitlements/check` with a Supabase Auth bearer token and JSON body `{ "product": "agent-center", "feature": "agent.create" }`. It returns `{ "allowed": false, "value": null }` when no valid right exists. A client must deny premium access whenever the request fails or `allowed` is not true. This route is deployed. Hosted testing returned `allowed: false` for an authenticated organization owner without a plan.

The versioned [Edge API contract](docs/openapi/core-v1.yaml) lists implemented routes. Migration `0008_product_catalog.sql` seeds ecosystem products as `planned`; a catalog entry does not imply commercial availability. The deployed `GET /v1/products` route returned all 29 catalog entries to an authenticated caller.

The private TypeScript package `@lyriq/sdk` contains typed clients for the currently implemented Edge routes. See the [Agent Center integration example](docs/agent-center-integration.md). It is not published to npm.

Billing Checkout requires a configured `sk_test_` secret, an `Idempotency-Key`, a registered price UUID, and an exact origin in `CORE_BILLING_RETURN_ORIGINS`. Return origins must be exact HTTPS origins (HTTP is accepted only for localhost or 127.0.0.1 during development). The stricter validation was deployed to the hosted Edge Function on 2026-12-25. Its dashboard test returned HTTP 200 for `GET /`; an authenticated Checkout cycle is still pending approved product origins and test prices. Checkout now rejects a second subscription attempt for a product when a registered subscription is incomplete, trialing, active, past due, unpaid or paused. Migration 0010 and the hosted Edge API now reserve one pending Checkout per organization and product for 26 hours. A different concurrent attempt returns 409; retrying the same idempotency key can reuse its URL once stored. The hosted billing catalog currently has zero prices, subscriptions and events. No real Stripe Checkout or signed webhook has been verified. No commercial prices are hardcoded. [Edge deployment details](docs/supabase-edge.md).

The BYOK slice adds encrypted provider keys per organization and a server-side text generation route for OpenAI, Anthropic Claude, Gemini, DeepSeek, Groq, Mistral, OpenRouter, Together and Perplexity. The SDK exposes credential management and generation methods. Migration 0009, the updated Edge Function and `BYOK_ENCRYPTION_KEY` are deployed. An authenticated Gemini smoke test passed with a disposable invalid key, including save, provider forwarding and deletion; a real Gemini generation returned 200 with text `OK`, and its key was removed afterward. The hosted rollout now includes organization request and input/output limits from migration 0011, with the default policy set to 25 generation requests per UTC day. The updated Edge Function returned HTTP 200 after deployment; authenticated policy and limit tests remain pending. See [BYOK deployment and security notes](docs/supabase-edge.md#byok-text-generation).

## Development and CI

Requirements: Node.js 24, pnpm 10, Docker and PostgreSQL 16. Run `corepack enable`, `corepack pnpm install --frozen-lockfile`, then apply the numbered migrations in `db/migrations` to an isolated development database. Never apply unreviewed migrations to production. Run `corepack pnpm typecheck` and `corepack pnpm build`; CI also tests tenant isolation, identity, invitations, membership permissions, Docker readiness and Edge Function typechecks.

Copy `.env.example` to `.env` for the local NestJS API. The Supabase project URL is public, while database credentials and Stripe keys must be supplied privately through environment secrets. The Console is a status page only and must not be publicly deployed without backend administrative authorization.

## Hosted smoke check

With a Supabase Auth user access token in `CORE_ACCESS_TOKEN`, run `node scripts/hosted-smoke.mjs`. Set `CORE_TEST_ORG_ID` to an organization owned by that user to check subscription reads and denied access to an unknown feature. The script only reads data and sends a non-mutating entitlement check; it never creates an organization or starts Checkout. See [Edge deployment details](docs/supabase-edge.md) for prerequisites and current limitations.
