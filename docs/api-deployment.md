# Core API with hosted Supabase

The hosted project has migrations 0001-0004. This guide publishes only the NestJS API; the Console has no admin authentication yet.

## Before starting

Use a server with Docker and outbound TLS access to the Supabase pooler and Auth endpoint. Rotate credentials previously shared in chat. Set `DATABASE_URL` as a server secret using the project's session pooler connection string, including `sslmode=require`. Set `SUPABASE_URL` to `https://qttllbedjynshqvbgozj.supabase.co`. Do not commit either the database password or a user access token.

The hosted tables currently have RLS enabled. The database role in the connection string must be able to read and write the `core` schema as required by the API. Review the role's grants and RLS behavior before exposing the service. A successful `/health/ready` proves basic schema visibility, but does not prove write permissions. The current backend enforces organization membership in its SQL queries; do not expose the `core` schema through Supabase's Data API.

## Run privately

From the repository root, provide `DATABASE_URL` and `SUPABASE_URL` as environment variables in your server's secret configuration, then run:

```sh
docker compose -f compose.api.yml up --build -d
docker compose -f compose.api.yml ps
```

The compose file binds the API to `127.0.0.1:4000`. Put an HTTPS reverse proxy with TLS in front of it before exposing it externally. Do not expose the status Console as an admin panel.

Check readiness and authentication from the server:

```sh
CORE_API_URL=http://127.0.0.1:4000 node scripts/smoke-api.mjs
```

With a real **user access token** from this Supabase project, set `SUPABASE_USER_ACCESS_TOKEN` in the environment and repeat the smoke check. The token must remain private. A successful organization listing verifies JWT signing, issuer, audience, SQL reads and RLS behavior together. Next, create a disposable organization through the API to verify SQL writes and audit, and confirm it appears only for that user. No hosted end-to-end test has yet been performed.

If the project's JWKS has no asymmetric keys, switch its Auth JWT signing configuration to an asymmetric mode and recheck before launch. Never copy a JWT signing secret into the API.

