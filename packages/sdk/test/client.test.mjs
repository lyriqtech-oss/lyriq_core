import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoreClient, CoreError } from '../dist/index.js';

test('passes access token to the hosted entitlement route', async () => {
  let observed;
  const client = new CoreClient({
    baseUrl: 'https://core.example/functions/v1/lyriq-core-api',
    getAccessToken: async () => 'session-jwt',
    fetch: async (url, init) => {
      observed = { url, init };
      return Response.json({ allowed: true, value: 2 });
    },
  });
  assert.deepEqual(await client.entitlements.check('org-id', 'agent-center', 'agent.create'), { allowed: true, value: 2 });
  assert.equal(observed.url, 'https://core.example/functions/v1/lyriq-core-api/v1/organizations/org-id/entitlements/check');
  assert.equal(observed.init.headers.authorization, 'Bearer session-jwt');
  assert.deepEqual(JSON.parse(observed.init.body), { product: 'agent-center', feature: 'agent.create' });
});

test('premium checks fail closed when Core denies or cannot respond', async () => {
  for (const fetch of [
    async () => Response.json({ allowed: false, value: null }),
    async () => new Response('unavailable', { status: 503 }),
    async () => { throw new Error('network failure') },
    async () => Response.json({ allowed: 'true' }),
  ]) {
    const client = new CoreClient({ baseUrl: 'https://core.example', getAccessToken: () => 'jwt', fetch });
    assert.equal(await client.entitlements.canUse('org', 'agent-center', 'agent.create'), false);
  }
});

test('does not call Core without a user token or over cleartext remote HTTP', async () => {
  assert.throws(() => new CoreClient({ baseUrl: 'http://core.example', getAccessToken: () => 'jwt' }));
  const client = new CoreClient({ baseUrl: 'https://core.example', getAccessToken: () => null,
    fetch: async () => { throw new Error('must not call'); } });
  await assert.rejects(client.products.list(), error => error instanceof CoreError && error.status === 401);
});
