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

test('BYOK management sends the secret only on write and handles deletion', async () => {
  const calls = [];
  const client = new CoreClient({
    baseUrl: 'https://core.example',
    getAccessToken: () => 'jwt',
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (init.method === 'DELETE') return new Response(null, { status: 204 });
      if (init.method === 'PUT') return Response.json({ provider: 'openai', fingerprint: '0123456789ab' });
      return Response.json([{ provider: 'openai', fingerprint: '0123456789ab' }]);
    },
  });
  const saved = await client.byok.setCredential('org-id', 'openai', 'sk-test-secret-123456');
  assert.equal(saved.fingerprint, '0123456789ab');
  assert.deepEqual(JSON.parse(calls[0].init.body), { apiKey: 'sk-test-secret-123456' });
  const listed = await client.byok.credentials('org-id');
  assert.equal(listed[0].fingerprint, '0123456789ab');
  assert.equal(JSON.stringify(listed).includes('sk-test-secret'), false);
  await client.byok.deleteCredential('org-id', 'openai');
  assert.equal(calls[2].init.method, 'DELETE');
});

test('BYOK generation uses organization and provider route', async () => {
  let observed;
  const client = new CoreClient({
    baseUrl: 'https://core.example',
    getAccessToken: () => 'jwt',
    fetch: async (url, init) => {
      observed = { url, init };
      return Response.json({ provider: 'gemini', model: 'gemini-test', text: 'hello', usage: null });
    },
  });
  const result = await client.byok.generate('org-id', 'gemini',
    { model: 'gemini-test', messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(result.text, 'hello');
  assert.equal(observed.url, 'https://core.example/v1/organizations/org-id/byok/generate/gemini');
  assert.equal(observed.init.headers.authorization, 'Bearer jwt');
});

test('BYOK policy updates use the authenticated organization route', async () => {
  const calls = [];
  const client = new CoreClient({
    baseUrl: 'https://core.example', getAccessToken: () => 'jwt',
    fetch: async (url, init) => {
      calls.push({ url, init });
      return Response.json({ dailyRequestLimit: 12, maxInputChars: 4000,
        maxOutputTokens: 512, requestsToday: 3 });
    },
  });
  const policy = { dailyRequestLimit: 12, maxInputChars: 4000, maxOutputTokens: 512 };
  assert.equal((await client.byok.setPolicy('org-id', policy)).requestsToday, 3);
  assert.equal(calls[0].url, 'https://core.example/v1/organizations/org-id/byok/policy');
  assert.equal(calls[0].init.method, 'PUT');
  assert.deepEqual(JSON.parse(calls[0].init.body), policy);
  assert.equal(calls[0].init.headers.authorization, 'Bearer jwt');
  assert.equal((await client.byok.policy('org-id')).dailyRequestLimit, 12);
  assert.equal(calls[1].init.method, undefined);
});
