# ADR 0001 - Initial boundaries

Status: Accepted for F0/F1 implementation.

The Core API owns organization membership and product entitlements. Supabase Auth issues identities; the Core stores only issuer and subject references, never passwords. PostgreSQL is the authority for organization membership. Client-provided organization IDs are selectors, not proof of membership.

The `core` schema is not exposed through Supabase's generated Data API. Public clients call the Core API, which validates a signed identity token, resolves membership in the database, and checks authorization and entitlements before a protected operation. Do not use a Supabase service-role credential in a browser.

Separate Core and ID projects can be introduced when the ID service owns its authentication boundary. References are keyed by issuer and subject and do not require foreign keys across projects.

Job execution, payments, BYOK secrets and administrative writes remain disabled until each has a security model and integration tests. The initial Console only reads health status and is not an authenticated administrative application.
