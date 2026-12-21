import postgres from 'npm:postgres@3.4.3'
import { createClient } from 'npm:@supabase/supabase-js@2'

const databaseUrl = Deno.env.get('SUPABASE_DB_URL')
const supabaseUrl = Deno.env.get('SUPABASE_URL')
const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}')
const sql = databaseUrl ? postgres(databaseUrl, { max: 1, prepare: false }) : null

const json = (body: unknown, status = 200) => Response.json(body, { status })
const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/
const stripeKey = Deno.env.get('STRIPE_SECRET_KEY')
const returnOrigins = (Deno.env.get('CORE_BILLING_RETURN_ORIGINS') || '').split(',').map(s => s.trim()).filter(Boolean)

async function stripePost(path: string, fields: Record<string, string>, idempotencyKey: string) {
  if (!stripeKey) throw new Error('Stripe is not configured')
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${stripeKey}`, 'content-type': 'application/x-www-form-urlencoded', 'Idempotency-Key': idempotencyKey },
    body: new URLSearchParams(fields),
  })
  if (!response.ok) throw new Error(`Stripe API returned ${response.status}`)
  return await response.json() as { id: string; url: string }
}

export default {
  async fetch(request: Request) {
    const path = new URL(request.url).pathname.replace(/^.*\/lyriq-core-api/, '') || '/'
    if (request.method === 'GET' && path === '/health/live') return json({ status: 'ok' })
    if (!sql || !supabaseUrl || !keys.default) return json({ error: 'Core is not configured' }, 503)

    try {
      if (request.method === 'GET' && (path === '/health/ready' || path === '/')) {
        const rows = await sql`SELECT to_regclass('core.schema_migrations') IS NOT NULL AS registry,
          to_regclass('core.organizations') IS NOT NULL AS organizations`
        return rows[0]?.registry && rows[0]?.organizations
          ? json({ status: 'ok' }) : json({ error: 'Core schema is incomplete' }, 503)
      }

      const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
      if (!token) return json({ error: 'Unauthorized' }, 401)
      const auth = createClient(supabaseUrl, keys.default, { auth: { persistSession: false } })
      const { data, error } = await auth.auth.getUser(token)
      if (error || !data.user) return json({ error: 'Unauthorized' }, 401)
      const issuer = `${supabaseUrl.replace(/\/$/, '')}/auth/v1`
      const subject = data.user.id

      const checkoutMatch = path.match(/^\/v1\/organizations\/([0-9a-f-]{36})\/billing\/(checkout|portal)$/)
      if (request.method === 'POST' && checkoutMatch) {
        if (!stripeKey?.startsWith('sk_test_') || !returnOrigins.length) return json({ error: 'Test billing is not configured' }, 503)
        const [ , organizationId, action ] = checkoutMatch
        const key = request.headers.get('idempotency-key')
        if (!key || !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) return json({ error: 'Idempotency-Key required' }, 400)
        let input: { priceId?: unknown; returnOrigin?: unknown }
        try { input = await request.json() } catch { return json({ error: 'Invalid JSON' }, 400) }
        if (!input || typeof input !== 'object' || typeof input.returnOrigin !== 'string'
          || !returnOrigins.includes(input.returnOrigin)) return json({ error: 'Invalid return origin' }, 400)
        const authorized = await sql`SELECT o.id FROM core.organizations o
          JOIN core.organization_members m ON m.organization_id = o.id
          JOIN core.user_references u ON u.id = m.user_id
          WHERE o.id = ${organizationId} AND o.archived_at IS NULL
            AND m.role IN ('owner', 'admin', 'billing_manager')
            AND u.identity_issuer = ${issuer} AND u.identity_subject = ${subject}`
        if (!authorized.length) return json({ error: 'Forbidden' }, 403)

        let providerPriceId: string | null = null
        if (action === 'checkout') {
          if (typeof input.priceId !== 'string' || !/^[0-9a-f-]{36}$/.test(input.priceId))
            return json({ error: 'Invalid price' }, 400)
          const prices = await sql`SELECT provider_price_id FROM core.billing_prices WHERE id = ${input.priceId}
            AND provider = 'stripe' AND active = true`
          if (!prices.length) return json({ error: 'Price not found' }, 404)
          providerPriceId = prices[0].provider_price_id as string
        }

        let customer = await sql`SELECT provider_customer_id FROM core.billing_customers
          WHERE organization_id = ${organizationId} AND provider = 'stripe'`
        if (!customer.length && action === 'portal') return json({ error: 'No billing customer' }, 404)
        if (!customer.length) {
          const created = await stripePost('customers', { 'metadata[lyriq_organization_id]': organizationId }, `customer-${organizationId}`)
          customer = await sql`INSERT INTO core.billing_customers(id, organization_id, provider, provider_customer_id)
            VALUES (${crypto.randomUUID()}, ${organizationId}, 'stripe', ${created.id})
            ON CONFLICT (organization_id) DO UPDATE SET organization_id = EXCLUDED.organization_id
            RETURNING provider_customer_id`
        }
        const customerId = customer[0].provider_customer_id as string
        if (action === 'portal') {
          const portal = await stripePost('billing_portal/sessions', {
            customer: customerId, return_url: `${input.returnOrigin}/billing`,
          }, `portal-${organizationId}-${key}`)
          return json({ url: portal.url })
        }
        const session = await stripePost('checkout/sessions', {
          mode: 'subscription', customer: customerId,
          'line_items[0][price]': providerPriceId!,
          'line_items[0][quantity]': '1',
          client_reference_id: organizationId,
          'subscription_data[metadata][lyriq_organization_id]': organizationId,
          success_url: `${input.returnOrigin}/billing?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${input.returnOrigin}/billing`,
        }, `checkout-${organizationId}-${key}`)
        return json({ url: session.url })
      }

      if (request.method === 'GET' && path === '/v1/billing/plans') {
        const rows = await sql`SELECT bp.id AS price_id, p.slug AS product, p.name AS product_name,
            pv.code AS plan, pv.version, pv.features,
            bp.currency, bp.unit_amount, bp.interval
          FROM core.billing_prices bp
          JOIN core.plan_versions pv ON pv.id = bp.plan_version_id
          JOIN core.products p ON p.id = pv.product_id
          WHERE bp.active = true AND p.state NOT IN ('disabled', 'deprecated')
          ORDER BY p.slug, pv.code, bp.currency, bp.interval LIMIT 200`
        return json(rows)
      }

      if (request.method === 'GET' && path === '/v1/products') {
        const rows = await sql`SELECT id, slug, name, description, category, state, metadata
          FROM core.products WHERE state <> 'disabled' ORDER BY name LIMIT 100`
        return json(rows)
      }

      const entitlementMatch = path.match(/^\/v1\/organizations\/([0-9a-f-]{36})\/entitlements\/check$/)
      if (request.method === 'POST' && entitlementMatch) {
        let input: { product?: unknown; feature?: unknown }
        try { input = await request.json() } catch { return json({ error: 'Invalid JSON' }, 400) }
        if (!input || typeof input !== 'object' || Array.isArray(input)
          || typeof input.product !== 'string' || input.product.length > 80 || !slugPattern.test(input.product)
          || typeof input.feature !== 'string' || input.feature.length > 100
          || !/^[a-z][a-z0-9._-]*$/.test(input.feature)) return json({ error: 'Invalid entitlement input' }, 400)
        const rows = await sql`SELECT pv.features -> ${input.feature} AS feature_value
          FROM core.organization_members m
          JOIN core.user_references u ON u.id = m.user_id
          JOIN core.organizations o ON o.id = m.organization_id AND o.archived_at IS NULL
          JOIN core.entitlements e ON e.organization_id = o.id
          JOIN core.products p ON p.id = e.product_id
          JOIN core.plan_versions pv ON pv.id = e.plan_version_id AND pv.product_id = p.id
          LEFT JOIN core.subscriptions s ON s.id = e.subscription_id AND s.organization_id = o.id
          WHERE o.id = ${entitlementMatch[1]} AND u.identity_issuer = ${issuer}
            AND u.identity_subject = ${subject} AND p.slug = ${input.product} AND p.state <> 'disabled'
            AND e.valid_from <= now() AND (e.valid_until IS NULL OR e.valid_until > now())
            AND (e.subscription_id IS NULL OR
              (s.status IN ('active', 'trialing') AND
               (s.current_period_end IS NULL OR s.current_period_end > now())))
          ORDER BY e.valid_from DESC LIMIT 1`
        const value: unknown = rows[0]?.feature_value ?? null
        return json({ allowed: value === true || (typeof value === 'number' && value > 0), value })
      }

      const billingMatch = path.match(/^\/v1\/organizations\/([0-9a-f-]{36})\/billing\/subscriptions$/)
      if (request.method === 'GET' && billingMatch) {
        const organizationId = billingMatch[1]
        const rows = await sql`SELECT s.id, s.status, s.current_period_end,
            s.cancel_at_period_end, p.slug AS product, pv.code AS plan,
            bp.currency, bp.unit_amount, bp.interval
          FROM core.subscriptions s
          JOIN core.organizations o ON o.id = s.organization_id AND o.archived_at IS NULL
          JOIN core.organization_members m ON m.organization_id = o.id
          JOIN core.user_references u ON u.id = m.user_id
          JOIN core.billing_prices bp ON bp.id = s.billing_price_id
          JOIN core.plan_versions pv ON pv.id = bp.plan_version_id
          JOIN core.products p ON p.id = pv.product_id
          WHERE o.id = ${organizationId} AND u.identity_issuer = ${issuer}
            AND u.identity_subject = ${subject}
            AND m.role IN ('owner', 'admin', 'billing_manager')
          ORDER BY s.created_at DESC LIMIT 100`
        return json(rows)
      }

      if (request.method === 'GET' && path === '/v1/organizations') {
        const rows = await sql`SELECT o.id, o.slug, o.name, o.kind, m.role
          FROM core.organizations o
          JOIN core.organization_members m ON m.organization_id = o.id
          JOIN core.user_references u ON u.id = m.user_id
          WHERE u.identity_issuer = ${issuer} AND u.identity_subject = ${subject}
            AND o.archived_at IS NULL
          ORDER BY o.created_at DESC LIMIT 100`
        return json(rows)
      }

      if (request.method === 'POST' && path === '/v1/organizations') {
        let input: { slug?: unknown; name?: unknown; kind?: unknown }
        try { input = await request.json() } catch { return json({ error: 'Invalid JSON' }, 400) }
        if (!input || typeof input !== 'object' || Array.isArray(input)
          || typeof input.slug !== 'string' || input.slug.length > 80 || !slugPattern.test(input.slug)
          || typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 160
          || !['personal', 'team', 'business', 'education', 'enterprise'].includes(String(input.kind))) {
          return json({ error: 'Invalid organization input' }, 400)
        }
        const id = crypto.randomUUID()
        const userId = crypto.randomUUID()
        const rows = await sql.begin(async tx => {
          const users = await tx`INSERT INTO core.user_references(id, identity_issuer, identity_subject)
            VALUES (${userId}, ${issuer}, ${subject})
            ON CONFLICT (identity_issuer, identity_subject)
            DO UPDATE SET identity_subject = EXCLUDED.identity_subject RETURNING id`
          const ownerId = users[0].id as string
          const created = await tx`INSERT INTO core.organizations(id, slug, name, kind, owner_id)
            VALUES (${id}, ${input.slug as string}, ${(input.name as string).trim()}, ${input.kind as string}, ${ownerId})
            RETURNING id, slug, name, kind`
          await tx`INSERT INTO core.organization_members(organization_id, user_id, role)
            VALUES (${id}, ${ownerId}, 'owner')`
          await tx`INSERT INTO core.audit_logs(organization_id, actor_id, action, resource_type, resource_id, outcome)
            VALUES (${id}, ${ownerId}, 'organization.create', 'organization', ${id}, 'success')`
          return created
        })
        return json(rows[0], 201)
      }
      return json({ error: 'Route not found' }, 404)
    } catch (error) {
      console.error('Core API request failed', error instanceof Error ? error.message : 'Unknown error')
      return json({ error: 'Internal server error' }, 500)
    }
  },
}

