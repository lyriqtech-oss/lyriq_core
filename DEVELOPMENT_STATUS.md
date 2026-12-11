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

No production deployment or Supabase mutation has been performed.

Supabase connection helper: Implemented; PowerShell syntax checked. Live read-only connection and hosted migrations pending user-run verification.
