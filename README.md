# Lyriq Core

Early F0/F1 foundation. Health probes, a live status page, basic organization creation and membership-scoped reads, product catalog reads and an entitlement check exist. Full RBAC, BYOK, billing and runtime are not implemented. Consult `DEVELOPMENT_STATUS.md` for verified status.

## Local setup

Requirements: Node.js 24, Docker, pnpm 10. Do not use a production database for the local migration.

```sh
corepack enable
pnpm install
docker compose up -d db
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U lyriq -d lyriq_core < db/migrations/0001_foundation.sql
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U lyriq -d lyriq_core < db/migrations/0002_identity_organizations_registry.sql
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U lyriq -d lyriq_core < db/migrations/0003_organization_invitations.sql
```

Copy `.env.example` to `.env`, then run `pnpm dev` from the repository root. The API starts on port 4000, the Console on port 3000. Check `/health/live`, `/health/ready`, and `/v1/health`. For the protected organization routes, configure the identity issuer, audience and HTTPS JWKS URL of a provider with asymmetric signing. Run `pnpm typecheck` and `pnpm build` before shipping. On PowerShell, pipe each migration with `Get-Content -Raw db/migrations/0001_foundation.sql | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U lyriq -d lyriq_core`, replacing the filename for the second migration.
Copy `.env.example` to `.env`, then run `pnpm dev` from the repository root. The API starts on port 4000, the Console on port 3000. Check `/health/live`, `/health/ready`, and `/v1/health`. For protected organization routes, configure the identity issuer, audience and HTTPS JWKS URL of a provider with asymmetric signing. Run `pnpm typecheck` and `pnpm build` before shipping. On PowerShell, pipe each migration with `Get-Content -Raw db/migrations/0001_foundation.sql | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U lyriq -d lyriq_core`, replacing the filename for each later migration.

An organization owner can create a seven-day, single-use invitation with `POST /v1/organizations/:id/invitations` and `{ "role": "member" }`. The API returns the token once; share it through a secure channel. An authenticated recipient accepts with `POST /v1/invitations/accept` and `{ "token": "..." }`. Email delivery, invitation revocation, recipient binding and rate limits are pending; do not enable invitations publicly before those controls are implemented.

An owner can update a member's role with `PATCH /v1/organizations/:id/members/:memberId` and `{ "role": "developer" }`, or remove access with `DELETE /v1/organizations/:id/members/:memberId`. Administrators may manage only manager, developer, member and viewer roles. The owner cannot be demoted or removed through these endpoints. Successful changes are audited. These routes require a valid user token and organization membership.

## Supabase integration

`SUPABASE_URL` is set to the provided project URL in `.env.example`; it is public configuration. Unless overridden, the API derives the Supabase Auth issuer and public JWKS URL from it. The project must use asymmetric JWT signing keys for this verification mode. An empty JWKS or legacy HS256 signing configuration cannot authenticate a user through this adapter; do not put a JWT signing secret in the app. The supplied `sb_secret_...` API key is not a PostgreSQL password and is not needed for JWT verification.

For hosted PostgreSQL, set `DATABASE_URL` to a connection string obtained from the project's Database → Connect panel, using an appropriate restricted role. Apply the SQL migrations to a nonproduction project first and review grants and backups before production use. No hosted migration has been run.

To check the supplied Supabase project directly from your own Windows PowerShell without logging into the dashboard, run `powershell -File scripts/supabase-db.ps1`. It asks for the database password without showing it and only runs read-only checks. After reviewing the result and backing up the project, run `powershell -File scripts/supabase-db.ps1 -Apply` to apply missing migrations. The script uses a temporary official PostgreSQL Docker client with TLS, checks for existing `core` tables, skips recorded migrations, and never prints the password. Because a database password was shared in chat, rotate it before using the script. The script itself has only been syntax-checked; hosted connectivity and migrations have not been verified.

The Console is deliberately only a status page. It must not be publicly deployed until administrative authentication and authorization are implemented. Production credentials belong in a secret manager, never in source code.
