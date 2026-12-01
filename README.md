# Lyriq Core

Early F0/F1 foundation. Health probes, a live status page, and basic organization creation and membership-scoped reads exist in source. The organization, product and entitlement tables have no complete API yet; RBAC, BYOK, billing and runtime are not implemented. None of the source has passed an installed build or database integration test yet.

## Local setup

Requirements: Node.js 24, Docker, pnpm 10. Do not use a production database for the local migration.

```sh
corepack enable
pnpm install
docker compose up -d db
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U lyriq -d lyriq_core < db/migrations/0001_foundation.sql
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U lyriq -d lyriq_core < db/migrations/0002_identity_organizations_registry.sql
```

Copy `.env.example` to `.env`, then run `pnpm dev` from the repository root. The API starts on port 4000, the Console on port 3000. Check `/health/live`, `/health/ready`, and `/v1/health`. For the protected organization routes, configure the identity issuer, audience and HTTPS JWKS URL of a provider with asymmetric signing. Run `pnpm typecheck` and `pnpm build` before shipping. On PowerShell, pipe each migration with `Get-Content -Raw db/migrations/0001_foundation.sql | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U lyriq -d lyriq_core`, replacing the filename for the second migration.

The Console is deliberately only a status page. It must not be publicly deployed until administrative authentication and authorization are implemented. Production credentials belong in a secret manager, never in source code.
