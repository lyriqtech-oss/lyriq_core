# Development status

Version: 0.1.0-alpha · F0 in progress

| Component | State | Verification |
| --- | --- | --- |
| Supabase PostgreSQL schema | Hosted | Migrations 0001–0007 applied; billing migration 0005 and subsequent migration batches returned success in SQL Editor |
| Core Edge API | Hosted | GET / returned 200 after billing deployment; unauthenticated request returned 401 in earlier smoke test |
| Organizations | Hosted slice | GET/POST organization routes; authenticated end-to-end user flow still untested because Auth has no users |
| Billing reads and checkout | Hosted code, inactive | Plans, subscription reads, checkout and portal routes; Stripe key, return origins and catalog prices not configured |
| Stripe webhook | Hosted, inactive | Published with gateway JWT verification OFF for this function only; unsigned call returned 503 Not configured without Stripe secrets |
| Stripe event processing | Implemented | Signature verification, duplicate detection, subscription sync and entitlement activation/revocation; CI typecheck passed, real Stripe event test pending |
| NestJS API, invitations and console | Tested in CI, not hosted | Build and integration suite passed; only the Edge API slice is deployed |
| BYOK and product administration | Planned | No hosted implementation |

The webhook needs `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SIGNING_SECRET` in Supabase Edge Function secrets. Configure `CORE_BILLING_RETURN_ORIGINS` for approved product billing URLs and register the Stripe event destination for subscription create/update/delete. The Stripe account activation is still incomplete, and no product prices or paying customers were created. Do not switch to live Stripe credentials before test-mode payment, cancellation, retries and tenant isolation have been verified.

Latest Core validation workflow passed: https://github.com/lyriqtech-oss/lyriq_core/actions/runs/50673184437

Deployment instructions and endpoint contract: [docs/supabase-edge.md](docs/supabase-edge.md).
