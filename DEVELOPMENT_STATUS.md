# Development status

Version: 0.1.0-alpha � F0 in progress

| Component | State | Verification |
| --- | --- | --- |
| Monorepo configuration | Tested | GitHub Actions install and build passed |
| Local PostgreSQL configuration | Tested in CI | Local Docker access denied |
| NestJS health API | Tested in CI | Build and health checks passed |
| Next.js status console | Tested in CI | Build passed |
| Initial SQL migration | Tested in CI | Applied against PostgreSQL 16 |
| Organization, registry and entitlement schema | Tested in CI | Applied against PostgreSQL 16 |
| Signed JWT identity guard and organization API | Implemented | CI typecheck passed; authentication flow tests pending |
| RBAC beyond owner membership | Planned | None |
| Public product registry reads | Implemented | CI build passed; route integration test pending |
| Membership-scoped entitlement check | Tested in CI | Owner, outsider and different organization cases passed |
| BYOK, billing, runtime | Deferred | None |

No production deployment or Supabase mutation has been performed.

