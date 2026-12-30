# Agent Center integration (Phase 2 alpha)

The Core Edge API uses the Supabase Auth access token. After a user signs in through Supabase Auth, supply that user's current token to `@lyriq/sdk`. Keep the Core's database credentials and Stripe secret entirely on the backend.

```ts
import { CoreClient } from '@lyriq/sdk'

const core = new CoreClient({
  baseUrl: 'https://qttllbedjynshqvbgozj.supabase.co/functions/v1/lyriq-core-api',
  getAccessToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
})

const organizations = await core.organizations.list()
const organizationId = organizations[0]?.id
if (!organizationId) throw new Error('Organization required')

// Agent Center backend must check immediately before granting the operation.
if (!await core.entitlements.canUse(organizationId, 'agent-center', 'agent.create')) {
  throw new Error('Agent creation is unavailable')
}
```

This example requires an initialized Supabase client named `supabase`. The check is an authorization decision, not a quota reservation. Until atomic usage accounting is implemented, do not use the numeric feature value as permission to create an unlimited number of agents. The Agent Center backend must enforce access and refuse premium operations when the Core request fails.

The [OpenAPI contract](openapi/core-v1.yaml) tracks the Edge routes in source. The catalog and entitlement check are deployed and were exercised with a confirmed Core Auth user. Agent Center still needs a Core organization mapping and a user token issued by the Core Supabase project (or a future secure identity bridge). Its current provider-key storage must be replaced by the Core BYOK vault before a production pilot.
