# Development status

Version: 0.1.0-alpha · F0 in progress

| Component | State | Verification |
| --- | --- | --- |
| Monorepo configuration | Tested | GitHub Actions install and build passed |
| Local PostgreSQL configuration | Tested in CI | Local Docker access denied |
| NestJS health API | Tested in CI | Build and health checks passed |
| Next.js status console | Tested in CI | Build passed |
| Initial SQL migration | Tested in CI | Applied against PostgreSQL 16 |
| Organization, registry and entitlement schema | Tested in CI | Applied against PostgreSQL 16 |
| Supabase-compatible asymmetric JWT guard | Tested in CI | Signature, issuer, audience, role and expiry checks passed with local signing keys; hosted project signing mode unverified |
| Organization API | Implemented | CI typecheck passed; route integration test pending |
| Member role changes and revocation | Tested in CI | Owner protection, admin delegation, cross-tenant denial and audit passed |
| Resource-level RBAC beyond membership | Planned | None |
| Public product registry reads | Implemented | CI build passed; route integration test pending |
| Membership-scoped entitlement check | Tested in CI | Owner, outsider and different organization cases passed |
| Organization invitations | Tested in CI | Permission, role escalation, single acceptance and membership tests passed; expiry-time test pending |
| BYOK, billing, runtime | Deferred | None |
| Dependency lockfile | Blocked | Local registry unavailable; export through CI logs rejected by automatic review |

Hosted Supabase schema was initialized on 2026-12-19 after explicit authorization. Migrations 0001 through 0004 verified in core.schema_migrations; 9 core tables and both entitlement integrity constraints confirmed. All 9 core tables have RLS enabled. No API deployment has been performed.

Supabase connection helper: Implemented; PowerShell syntax checked. Live read-only connection and hosted migrations pending user-run verification.

## Increment toward 0.2.0-alpha

Migration 0004 enforces matching entitlement plan/product; archived organizations are denied. Integration coverage added; CI validation pending. Hosted Supabase migrations 0001–0004 were applied and verified; API deployment remains pending. Next: reproducible dependencies, verified migration runner, invitation hardening, then product administration, Stripe test mode and BYOK.

Invitation acceptance now checks the organization is active under a row lock; archived organizations reject creation and acceptance. GitHub Actions run 50563548913 passed migrations, typecheck, build, invitation integration and other checks. This API change is not deployed; the hosted database remains at migrations 0001–0004.

Organization name updates (owner/admin) and owner-only archival are implemented with transaction-scoped authorization and audit. GitHub Actions run 50564141061 passed the new integration test and all prior checks. The API is not yet deployed; these routes are not live on Supabase.

Invitation revocation is implemented at DELETE /v1/organizations/:id/invitations/:invitationId, with role scope checks, row locking, replay denial and audit. GitHub Actions run 50654773974 passed. API deployment remains pending.
