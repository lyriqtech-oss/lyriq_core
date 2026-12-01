# Lyriq Core

Early F0 foundation. Only health probes and a live status page exist; identity, organizations, permissions, BYOK, billing and runtime are not yet implemented.

## Local setup

Requirements: Node.js 24, Docker, pnpm 10. Do not use a production database for the local migration.

```sh
corepack enable
pnpm install
docker compose up -d db
docker compose exec -T db psql -U lyriq -d lyriq_core -f /dev/stdin < db/migrations/0001_foundation.sql
```

Copy `.env.example` to `.env`, then run `pnpm dev` with environment variables available to both processes. The API starts on port 4000, the Console on port 3000. Check `/health/live`, `/health/ready`, and `/v1/health`. Run `pnpm typecheck` and `pnpm build` before shipping. On PowerShell, pipe the migration with `Get-Content -Raw db/migrations/0001_foundation.sql | docker compose exec -T db psql -U lyriq -d lyriq_core`.

The Console is deliberately only a status page. It must not be publicly deployed until administrative authentication and authorization are implemented. Production credentials belong in a secret manager, never in source code.
