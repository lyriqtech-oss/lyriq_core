import assert from 'node:assert/strict'

const baseUrl = (process.env.CORE_API_URL || 'https://qttllbedjynshqvbgozj.supabase.co/functions/v1/lyriq-core-api').replace(/\/$/, '')
const accessToken = process.env.CORE_ACCESS_TOKEN
const organizationId = process.env.CORE_TEST_ORG_ID
const target = new URL(baseUrl)

if (target.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(target.hostname)) {
  console.error('CORE_API_URL must use HTTPS (except for local tests).')
  process.exit(1)
}

if (!accessToken) {
  console.error('CORE_ACCESS_TOKEN is required (a Supabase Auth user access token).')
  process.exit(1)
}
if (organizationId && !/^[0-9a-f-]{36}$/.test(organizationId)) {
  console.error('CORE_TEST_ORG_ID must be a UUID.')
  process.exit(1)
}

async function call(path, init = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { accept: 'application/json', authorization: `Bearer ${accessToken}`, ...init.headers },
    signal: AbortSignal.timeout(15_000),
  })
  const body = await response.json().catch(() => null)
  return { status: response.status, body }
}

async function main() {
  const live = await call('/health/live')
  assert.equal(live.status, 200, 'liveness failed')
  assert.equal(live.body?.status, 'ok')

  const ready = await call('/health/ready')
  assert.equal(ready.status, 200, 'readiness failed')
  assert.equal(ready.body?.status, 'ok')

  const products = await call('/v1/products')
  assert.equal(products.status, 200, 'product route failed')
  assert.ok(Array.isArray(products.body) && products.body.some(product => product.slug === 'agent-center'), 'agent-center missing from catalog')

  const plans = await call('/v1/billing/plans')
  assert.equal(plans.status, 200, 'plan route failed')
  assert.ok(Array.isArray(plans.body), 'plans must be an array')

  const organizations = await call('/v1/organizations')
  assert.equal(organizations.status, 200, 'organization route failed')
  assert.ok(Array.isArray(organizations.body), 'organizations must be an array')

  if (organizationId) {
    assert.ok(organizations.body.some(org => org.id === organizationId), 'test organization is not visible to this user')
    const subscriptions = await call(`/v1/organizations/${organizationId}/billing/subscriptions`)
    assert.equal(subscriptions.status, 200, 'subscription route failed')
    assert.ok(Array.isArray(subscriptions.body), 'subscriptions must be an array')

    const credentials = await call(`/v1/organizations/${organizationId}/byok/credentials`)
    assert.equal(credentials.status, 200, 'BYOK metadata route failed')
    assert.ok(Array.isArray(credentials.body), 'BYOK credentials must be an array')
    for (const credential of credentials.body) {
      assert.deepEqual(Object.keys(credential).sort(),
        ['created_at', 'fingerprint', 'provider', 'rotated_at'],
        'BYOK metadata must not expose a key or ciphertext')
    }

    const policy = await call(`/v1/organizations/${organizationId}/byok/policy`)
    assert.equal(policy.status, 200, 'BYOK policy route failed')
    assert.ok(Number.isInteger(policy.body?.dailyRequestLimit), 'daily BYOK limit must be an integer')
    assert.ok(Number.isInteger(policy.body?.maxInputChars), 'BYOK input cap must be an integer')
    assert.ok(Number.isInteger(policy.body?.maxOutputTokens), 'BYOK output cap must be an integer')
    assert.ok(Number.isInteger(policy.body?.requestsToday), 'BYOK usage count must be an integer')

    const denied = await call(`/v1/organizations/${organizationId}/entitlements/check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ product: 'core-smoke-no-such-product', feature: 'never.granted' }),
    })
    assert.equal(denied.status, 200, 'entitlement route failed')
    assert.equal(denied.body?.allowed, false, 'unknown product must be denied')
  }

  const anonymous = await fetch(`${baseUrl}/v1/products`, { signal: AbortSignal.timeout(15_000) })
  assert.equal(anonymous.status, 401, 'anonymous catalog request must be rejected')

  console.log(JSON.stringify({ ok: true, products: products.body.length, plans: plans.body.length, organizations: organizations.body.length, organizationChecked: Boolean(organizationId) }))
}

main().catch(error => {
  console.error(`Hosted smoke test failed: ${error.message}`)
  process.exitCode = 1
})
