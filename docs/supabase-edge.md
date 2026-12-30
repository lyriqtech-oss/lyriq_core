# Hosted Lyriq Core API

The Supabase Edge Function at `supabase/functions/lyriq-core-api/index.ts` is the hosted entry point. It uses Supabase's injected `SUPABASE_DB_URL`, `SUPABASE_URL` and publishable key dictionary. It requires a valid Supabase user token for organization routes and performs membership checks in SQL. No database password is stored in source.

The hosted slice supports health, catalog, organization, entitlement and test billing routes under `/functions/v1/lyriq-core-api`; see [the Edge API contract](openapi/core-v1.yaml). Other NestJS routes are not yet available through the Edge Function. JWT verification at the gateway stays enabled, including for health routes, and protected routes additionally resolve the user through Supabase Auth.

Browser clients call the Edge API with a Supabase Auth bearer token. Set `CORE_CORS_ALLOWED_ORIGINS` to a comma-separated list of exact HTTPS origins for each product, such as `https://app.example.com`. Explicit `http://localhost` or `http://127.0.0.1` origins are allowed for local development. The setting is empty by default, so unlisted browser origins receive 403 on `OPTIONS` preflight and no `Access-Control-Allow-Origin` response header. This was verified against the hosted function with an unlisted test origin. Listed origins receive a 204 preflight and matching CORS response headers. The allowed request headers include `Idempotency-Key` for browser checkout calls. CORS is not an authorization boundary: every protected route still verifies the token and organization membership.

Billing groundwork in migration `0005_billing.sql` records provider prices, one Stripe customer per organization, subscription state, and deduplicated Stripe event IDs. After applying the billing migrations, authenticated users may read `GET /v1/billing/plans`; organization owners, admins, and billing managers may read `GET /v1/organizations/{id}/billing/subscriptions`. The hosted billing price list is empty because no active prices are registered. Checkout also waits for approved return origins. Migration 0010 stores one pending Checkout reservation per organization and product for 26 hours. Same-key retries can reuse the stored URL; another concurrent attempt receives 409. A retry with the same idempotency key and return origin now replays the Stripe request with the same Stripe idempotency key when the reservation has no stored URL. An uncertain Stripe response may still require operational reconciliation. A signed Stripe event and payment have not been verified. No payment is taken without that configuration. Never write a subscription or entitlement from a browser request.

## Stripe rollout

Migrations 0001 through 0011 are applied in the hosted project. In a new environment, apply the numbered migrations in order. Configure Edge Function secrets `STRIPE_SECRET_KEY` (begin with a test-mode `sk_test_...`), `STRIPE_WEBHOOK_SIGNING_SECRET` (the endpoint-specific `whsec_...`), and `CORE_BILLING_RETURN_ORIGINS` (comma-separated exact HTTPS origins for product billing pages). Keep secrets in the Supabase dashboard, never in source or product clients. Deploy `stripe-webhook` with `verify_jwt = false` because Stripe authenticates using its raw-body signature. Register `https://qttllbedjynshqvbgozj.supabase.co/functions/v1/stripe-webhook` as a Stripe event destination for `customer.subscription.created`, `customer.subscription.updated`, and `customer.subscription.deleted`.

Register products, immutable plan versions and their Stripe recurring Price IDs in `core.products`, `core.plan_versions`, and `core.billing_prices` using a controlled administrative process. Do not permit arbitrary product clients to write prices. After an authenticated organization owner, admin or billing manager sends `POST /v1/organizations/{id}/billing/checkout` with `{ "priceId": "<Core billing price UUID>", "returnOrigin": "https://product.example" }` and a unique `Idempotency-Key` header, the API returns a Stripe Checkout URL. `POST /v1/organizations/{id}/billing/portal` with `{ "returnOrigin": "https://product.example" }` opens the Stripe customer portal. The return origin must be explicitly allowlisted. Returning from Checkout does not activate access: verified subscription webhooks synchronize state and activate or close the subscription-linked entitlement. `active` and `trialing` grant access; all other statuses close it. Product applications only request a checkout URL and query entitlements or subscription state through the Core.

Before live mode, test successful payment, cancellation, failed payment, duplicate/out-of-order events, price changes, and cross-organization denial in Stripe test mode. Decide tax, refunds, grace period and product pricing separately. Do not copy Stripe keys into the repository.

Deploy the function through the Supabase Dashboard editor or with `supabase functions deploy lyriq-core-api --project-ref qttllbedjynshqvbgozj`. This command requires an authenticated Supabase CLI session. Check the function logs and invoke it using a real user access token. Create one test organization and list it again to verify Auth, database writes, audit, and tenant filtering. Do not publish the NestJS status console as an admin interface.


## Hosted verification

On 2026-12-23, migration 0008 and both Edge Functions were deployed to project `qttllbedjynshqvbgozj`. A confirmed Auth user created a test organization through the Edge API. Catalog listing returned 29 products, organization listing returned the new organization with `owner` role, and an entitlement check for `agent-center` / `agent.create` returned `{ "allowed": false, "value": null }` without a plan. The Core health route returned 200. The webhook rejected an unsigned request with 400 `Missing signature`. Database records for organization membership and creation audit were verified.

To repeat the read-only hosted checks, set `CORE_ACCESS_TOKEN` to a fresh Supabase Auth user access token and run:

```sh
CORE_TEST_ORG_ID="$ORG_ID" node scripts/hosted-smoke.mjs
```

Set `ORG_ID` to the UUID of an organization owned by that user. `CORE_TEST_ORG_ID` is optional. The script checks health, catalog, plans, organization visibility, anonymous rejection, and, when the organization ID is given, subscription reads, BYOK metadata shape, and denial for an unknown product. It does not start Checkout or write data. Keep the token out of source and command history.

The default Auth Site URL is still `http://localhost:3000`, with no redirect URLs. Email invitations confirm the user, but their final browser redirect fails until a real application callback is configured. Add each product callback URL to the Supabase Auth redirect allowlist when that application exists. `CORE_BILLING_RETURN_ORIGINS` is intentionally unset until product billing pages exist; no active billing prices exist, so signed Stripe payment and webhook processing remain unverified.

## BYOK text generation

Migration `0009_byok_credentials.sql` and the updated Edge function were deployed on 2026-12-23. The table has RLS enabled with no direct client policies. `BYOK_ENCRYPTION_KEY` was configured as a base64 encoded 32 byte random key in Supabase Edge Function secrets. Keep a separate secure backup of the root key before storing real provider credentials; losing it makes stored keys unreadable. Do not commit it or put it in a client application. The API returns 503 for key writes and generation if this secret is absent.

Hosted smoke test on 2026-12-23: authenticated `GET` returned an empty list; `PUT` of a disposable invalid Gemini key returned 200; `POST` generation decrypted and forwarded it to Gemini, which rejected it with provider status 400 (Core returned 502); `DELETE` returned 204; a final `GET` returned an empty list. A second temporary test with an authorized real Gemini key returned 200 with text `OK`; deletion returned 204 and the final credential list was empty. Audit records show one successful and one failed generation, with matching saves and deletions. No provider key remains in the Core database.

The API supports `openai`, `anthropic`, `gemini`, `deepseek`, `groq`, `mistral`, `openrouter`, `together` and `perplexity`. A key is scoped to one organization and provider. Owners and admins can save, rotate, list metadata and remove keys. Owners, admins and developers can generate text. Every write and generation attempt that reaches a provider is audited. Keys are encrypted with AES-256-GCM using the organization and provider as authenticated data; the database stores ciphertext, nonce and a short fingerprint. The API never returns the key or ciphertext.

Migration `0011_byok_usage_limits.sql` is deployed and adds private, RLS-protected policy and daily usage tables. `GET /v1/organizations/{id}/byok/policy` returns the effective policy and requests reserved for the current UTC day. Owners and admins can change it with `PUT` and `{ "dailyRequestLimit": 25, "maxInputChars": 8000, "maxOutputTokens": 1024 }`. Those values are the defaults when no policy row exists. A limit of zero disables generation; permitted daily limits are 0–1000, input caps 1–32000 characters, and output caps 1–4096 tokens. The API atomically reserves one request before contacting a provider; provider failures still consume the reservation. Exceeding the daily limit returns 429. This limits request volume and per-request size, but does not guarantee a monetary spend cap because model pricing differs by provider.

```sh
curl -X PUT "$CORE_API_URL/v1/organizations/$ORG_ID/byok/credentials/openai" \
  -H "Authorization: Bearer $CORE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"apiKey":"YOUR_PROVIDER_KEY"}'

curl -X POST "$CORE_API_URL/v1/organizations/$ORG_ID/byok/generate/openai" \
  -H "Authorization: Bearer $CORE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"model":"YOUR_MODEL","messages":[{"role":"user","content":"Say hello"}],"maxOutputTokens":128}'
```

Enter real keys through a secure UI or secret input, not as shell arguments or source code. The sample `YOUR_PROVIDER_KEY` is a placeholder. The generation endpoint accepts text messages only and has absolute caps of 32,000 input characters and 4,096 output tokens, further constrained by the organization's BYOK policy. It does not support streaming, tools, images or arbitrary provider URLs. Provider errors return a generic response with the upstream status; prompts, responses and keys are not written to Core audit logs. Before production use, add monetary spend controls, service identities, and an operational root-key rotation procedure.

The 0011 migration and updated Core Edge Function were published on 2026-12-30 from commit `130dc4ae3b016f0babecaf2d3564869a05aa3968`. Supabase reported a successful function update and the dashboard `GET /` test returned 200 with `{ "status": "ok" }`. Authenticated hosted policy reads and 429 exhaustion are not yet verified. CI run 52838616438 passed the migration and code checks.
