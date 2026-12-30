import postgres from 'npm:postgres@3.4.3'
import { createClient } from 'npm:@supabase/supabase-js@2'

const databaseUrl = Deno.env.get('SUPABASE_DB_URL')
const supabaseUrl = Deno.env.get('SUPABASE_URL')
const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}')
const sql = databaseUrl ? postgres(databaseUrl, { max: 1, prepare: false }) : null

export function configuredOrigins(value: string): string[] {
  return value.split(',').map(origin => origin.trim()).filter(origin => {
    try {
      const url = new URL(origin)
      return url.origin === origin && (url.protocol === 'https:'
        || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
    } catch { return false }
  })
}
const corsOrigins = configuredOrigins(Deno.env.get('CORE_CORS_ALLOWED_ORIGINS') || '')
const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/
const stripeKey = Deno.env.get('STRIPE_SECRET_KEY')
const returnOrigins = configuredOrigins(Deno.env.get('CORE_BILLING_RETURN_ORIGINS') || '')
const byokRootKey = Deno.env.get('BYOK_ENCRYPTION_KEY')
const defaultByokPolicy = { dailyRequestLimit: 25, maxInputChars: 8000, maxOutputTokens: 1024 }
const byokProviders = {
  openai: { url: 'https://api.openai.com/v1/chat/completions', kind: 'chat' },
  anthropic: { url: 'https://api.anthropic.com/v1/messages', kind: 'anthropic' },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/models/', kind: 'gemini' },
  deepseek: { url: 'https://api.deepseek.com/chat/completions', kind: 'chat' },
  groq: { url: 'https://api.groq.com/openai/v1/chat/completions', kind: 'chat' },
  mistral: { url: 'https://api.mistral.ai/v1/chat/completions', kind: 'chat' },
  openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', kind: 'chat' },
  together: { url: 'https://api.together.ai/v1/chat/completions', kind: 'chat' },
  perplexity: { url: 'https://api.perplexity.ai/orchestrator/v1/chat/completions', kind: 'chat' },
} as const
type ByokProvider = keyof typeof byokProviders
type ByokMessage = { role: 'system' | 'user' | 'assistant'; content: string }

function isByokProvider(value: string): value is ByokProvider {
  return Object.prototype.hasOwnProperty.call(byokProviders, value)
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function unhex(value: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/.test(value)) throw new Error('Invalid encrypted credential')
  return Uint8Array.from(value.match(/../g)!, pair => parseInt(pair, 16))
}

function bytesBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return buffer
}

async function encryptionKey(): Promise<CryptoKey | null> {
  if (!byokRootKey) return null
  let raw: Uint8Array
  try { raw = Uint8Array.from(atob(byokRootKey), character => character.charCodeAt(0)) }
  catch { return null }
  if (raw.length !== 32) return null
  return await crypto.subtle.importKey('raw', bytesBuffer(raw), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

async function encryptCredential(key: CryptoKey, organizationId: string, provider: string, secret: string) {
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const aad = new TextEncoder().encode(`${organizationId}:${provider}`)
  const bytes = new TextEncoder().encode(secret)
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: aad }, key, bytes,
  ))
  const fingerprint = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).slice(0, 12)
  return { ciphertext: hex(ciphertext), nonce: hex(nonce), fingerprint }
}

async function decryptCredential(key: CryptoKey, organizationId: string, provider: string, ciphertext: string, nonce: string) {
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytesBuffer(unhex(nonce)), additionalData: new TextEncoder().encode(`${organizationId}:${provider}`) },
    key, bytesBuffer(unhex(ciphertext)),
  )
  return new TextDecoder().decode(plaintext)
}

async function limitedJson(request: Request): Promise<unknown> {
  const raw = await request.text()
  if (raw.length > 64_000) throw new Error('Request body too large')
  return JSON.parse(raw)
}

function validGeneration(input: unknown): input is { model: string; messages: ByokMessage[]; maxOutputTokens?: number } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false
  const value = input as Record<string, unknown>
  if (Object.keys(value).some(key => !['model', 'messages', 'maxOutputTokens'].includes(key))
    || typeof value.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(value.model)
    || !Array.isArray(value.messages) || value.messages.length < 1 || value.messages.length > 40
    || (value.maxOutputTokens !== undefined && (typeof value.maxOutputTokens !== 'number'
      || !Number.isInteger(value.maxOutputTokens)
      || (value.maxOutputTokens as number) < 1 || (value.maxOutputTokens as number) > 4096))) return false
  let size = 0
  for (const message of value.messages) {
    if (!message || typeof message !== 'object' || Array.isArray(message)
      || Object.keys(message).some(key => !['role', 'content'].includes(key))
      || !['system', 'user', 'assistant'].includes(message.role)
      || typeof message.content !== 'string' || !message.content.trim()) return false
    size += message.content.length
  }
  return size <= 32_000 && value.messages.some(message => message.role !== 'system')
}

function validByokPolicy(input: unknown): input is typeof defaultByokPolicy {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false
  const value = input as Record<string, unknown>
  if (Object.keys(value).length !== 3) return false
  return typeof value.dailyRequestLimit === 'number'
    && Number.isInteger(value.dailyRequestLimit) && value.dailyRequestLimit >= 0
    && (value.dailyRequestLimit as number) <= 1000
    && typeof value.maxInputChars === 'number'
    && Number.isInteger(value.maxInputChars) && value.maxInputChars >= 1
    && (value.maxInputChars as number) <= 32000
    && typeof value.maxOutputTokens === 'number'
    && Number.isInteger(value.maxOutputTokens) && value.maxOutputTokens >= 1
    && (value.maxOutputTokens as number) <= 4096
}

async function generateWithProvider(provider: ByokProvider, apiKey: string, input: { model: string; messages: ByokMessage[]; maxOutputTokens?: number }, transport: typeof fetch = fetch) {
  const config = byokProviders[provider]
  const maxTokens = input.maxOutputTokens ?? 1024
  let url: string = config.url
  let body: Record<string, unknown>
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (config.kind === 'anthropic') {
    headers['x-api-key'] = apiKey
    headers['anthropic-version'] = '2026-10-21'
    body = { model: input.model, max_tokens: maxTokens,
      messages: input.messages.filter(message => message.role !== 'system') }
    const system = input.messages.filter(message => message.role === 'system').map(message => message.content).join('\n')
    if (system) body.system = system
  } else if (config.kind === 'gemini') {
    if (input.model.includes('/') || input.model.includes(':')) throw new Error('Invalid Gemini model')
    url += `${encodeURIComponent(input.model)}:generateContent`
    headers['x-goog-api-key'] = apiKey
    body = {
      contents: input.messages.filter(message => message.role !== 'system').map(message => ({
        role: message.role === 'assistant' ? 'model' : 'user', parts: [{ text: message.content }],
      })),
      generationConfig: { maxOutputTokens: maxTokens },
    }
    const system = input.messages.filter(message => message.role === 'system').map(message => message.content).join('\n')
    if (system) body.systemInstruction = { parts: [{ text: system }] }
  } else {
    headers.authorization = `Bearer ${apiKey}`
    body = { model: input.model, messages: input.messages, stream: false }
    if (provider === 'openai') body.max_completion_tokens = maxTokens
    else body.max_tokens = maxTokens
  }
  try {
    const response = await transport(url, {
      method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) return { ok: false, status: response.status, text: null, usage: null }
    const raw = await response.text()
    if (raw.length > 1_000_000) throw new Error('Provider response too large')
    const result = JSON.parse(raw)
    const text = config.kind === 'anthropic'
      ? result.content?.filter((part: { type?: string }) => part.type === 'text').map((part: { text?: string }) => part.text ?? '').join('')
      : config.kind === 'gemini'
        ? result.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text ?? '').join('')
        : result.choices?.[0]?.message?.content
    if (typeof text !== 'string') throw new Error('Provider returned no text')
    return { ok: true, status: 200, text, usage: result.usage ?? result.usageMetadata ?? null }
  } catch {
    return { ok: false, status: 0, text: null, usage: null }
  }
}

export { encryptCredential, decryptCredential, validGeneration, validByokPolicy, generateWithProvider }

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
    const origin = request.headers.get('origin')
    const corsHeaders: Record<string, string> = { Vary: 'Origin' }
    if (origin && corsOrigins.includes(origin)) {
      corsHeaders['Access-Control-Allow-Origin'] = origin
      corsHeaders['Access-Control-Allow-Headers'] = 'authorization, apikey, content-type, idempotency-key, x-client-info, x-retry-count, traceparent, tracestate, baggage'
      corsHeaders['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, OPTIONS'
    }
    const json = (body: unknown, status = 200) => Response.json(body, { status, headers: corsHeaders })
    if (request.method === 'OPTIONS') return origin && corsOrigins.includes(origin)
      ? new Response(null, { status: 204, headers: corsHeaders })
      : json({ error: 'Origin not allowed' }, 403)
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

      const credentialMatch = path.match(/^\/v1\/organizations\/([0-9a-f-]{36})\/byok\/credentials(?:\/([a-z][a-z0-9-]{1,39}))?$/)
      const generationMatch = path.match(/^\/v1\/organizations\/([0-9a-f-]{36})\/byok\/generate\/([a-z][a-z0-9-]{1,39})$/)
      const policyMatch = path.match(/^\/v1\/organizations\/([0-9a-f-]{36})\/byok\/policy$/)
      if (credentialMatch || generationMatch || policyMatch) {
        const match = credentialMatch ?? generationMatch ?? policyMatch!
        const organizationId = match[1]
        const provider = match[2]
        const members = await sql`SELECT m.role, u.id AS actor_id FROM core.organizations o
          JOIN core.organization_members m ON m.organization_id = o.id
          JOIN core.user_references u ON u.id = m.user_id
          WHERE o.id = ${organizationId} AND o.archived_at IS NULL
            AND u.identity_issuer = ${issuer} AND u.identity_subject = ${subject}`
        if (!members.length) return json({ error: 'Forbidden' }, 403)
        const role = members[0].role as string
        const actorId = members[0].actor_id as string

        if (policyMatch) {
          if (request.method === 'PUT') {
            if (!['owner', 'admin'].includes(role)) return json({ error: 'Forbidden' }, 403)
            let input: unknown
            try { input = await limitedJson(request) } catch { return json({ error: 'Invalid JSON' }, 400) }
            if (!validByokPolicy(input)) return json({ error: 'Invalid BYOK policy' }, 400)
            await sql.begin(async tx => {
              await tx`INSERT INTO core.byok_policies
                (organization_id, daily_request_limit, max_input_chars, max_output_tokens, updated_by)
                VALUES (${organizationId}, ${input.dailyRequestLimit}, ${input.maxInputChars},
                  ${input.maxOutputTokens}, ${actorId})
                ON CONFLICT (organization_id) DO UPDATE SET
                  daily_request_limit = EXCLUDED.daily_request_limit,
                  max_input_chars = EXCLUDED.max_input_chars,
                  max_output_tokens = EXCLUDED.max_output_tokens,
                  updated_by = EXCLUDED.updated_by, updated_at = now()`
              await tx`INSERT INTO core.audit_logs
                (organization_id, actor_id, action, resource_type, resource_id, outcome)
                VALUES (${organizationId}, ${actorId}, 'byok.policy.update', 'byok_policy',
                  ${organizationId}, 'success')`
            })
          } else if (request.method !== 'GET') return json({ error: 'Route not found' }, 404)
          const rows = await sql`SELECT p.daily_request_limit, p.max_input_chars, p.max_output_tokens,
              COALESCE(u.requests, 0) AS requests_today
            FROM (SELECT ${organizationId}::uuid AS organization_id) target
            LEFT JOIN core.byok_policies p ON p.organization_id = target.organization_id
            LEFT JOIN core.byok_daily_usage u ON u.organization_id = target.organization_id
              AND u.usage_day = (now() AT TIME ZONE 'UTC')::date`
          return json({
            dailyRequestLimit: rows[0]?.daily_request_limit ?? defaultByokPolicy.dailyRequestLimit,
            maxInputChars: rows[0]?.max_input_chars ?? defaultByokPolicy.maxInputChars,
            maxOutputTokens: rows[0]?.max_output_tokens ?? defaultByokPolicy.maxOutputTokens,
            requestsToday: rows[0]?.requests_today ?? 0,
          })
        }

        if (credentialMatch) {
          if (!['owner', 'admin'].includes(role)) return json({ error: 'Forbidden' }, 403)
          if (request.method === 'GET' && !provider) {
            const rows = await sql`SELECT provider, fingerprint, created_at, rotated_at
              FROM core.byok_credentials WHERE organization_id = ${organizationId} ORDER BY provider`
            return json(rows)
          }
          if (!provider || !isByokProvider(provider)) return json({ error: 'Unsupported provider' }, 400)
          if (request.method === 'PUT') {
            const key = await encryptionKey()
            if (!key) return json({ error: 'BYOK encryption is not configured' }, 503)
            let input: unknown
            try { input = await limitedJson(request) } catch { return json({ error: 'Invalid JSON' }, 400) }
            if (!input || typeof input !== 'object' || Array.isArray(input)
              || Object.keys(input).length !== 1 || typeof (input as { apiKey?: unknown }).apiKey !== 'string') {
              return json({ error: 'Invalid credential input' }, 400)
            }
            const apiKey = (input as { apiKey: string }).apiKey
            if (!/^[\x21-\x7e]{16,4096}$/.test(apiKey))
              return json({ error: 'Invalid credential input' }, 400)
            const encrypted = await encryptCredential(key, organizationId, provider, apiKey)
            const rows = await sql.begin(async tx => {
              const saved = await tx`INSERT INTO core.byok_credentials
                (id, organization_id, provider, ciphertext, nonce, fingerprint, created_by)
                VALUES (${crypto.randomUUID()}, ${organizationId}, ${provider},
                  decode(${encrypted.ciphertext}, 'hex'), decode(${encrypted.nonce}, 'hex'),
                  ${encrypted.fingerprint}, ${actorId})
                ON CONFLICT (organization_id, provider) DO UPDATE SET
                  ciphertext = EXCLUDED.ciphertext, nonce = EXCLUDED.nonce,
                  fingerprint = EXCLUDED.fingerprint, created_by = EXCLUDED.created_by,
                  rotated_at = now()
                RETURNING provider, fingerprint, created_at, rotated_at`
              await tx`INSERT INTO core.audit_logs(organization_id, actor_id, action, resource_type, resource_id, outcome)
                VALUES (${organizationId}, ${actorId}, 'byok.credential.save', 'byok_credential', ${provider}, 'success')`
              return saved
            })
            return json(rows[0])
          }
          if (request.method === 'DELETE') {
            const rows = await sql.begin(async tx => {
              const deleted = await tx`DELETE FROM core.byok_credentials
                WHERE organization_id = ${organizationId} AND provider = ${provider} RETURNING id`
              if (deleted.length) await tx`INSERT INTO core.audit_logs
                (organization_id, actor_id, action, resource_type, resource_id, outcome)
                VALUES (${organizationId}, ${actorId}, 'byok.credential.delete', 'byok_credential', ${provider}, 'success')`
              return deleted
            })
            return rows.length ? new Response(null, { status: 204, headers: corsHeaders }) : json({ error: 'Credential not found' }, 404)
          }
        }

        if (generationMatch && request.method === 'POST') {
          if (!['owner', 'admin', 'developer'].includes(role)) return json({ error: 'Forbidden' }, 403)
          if (!provider || !isByokProvider(provider)) return json({ error: 'Unsupported provider' }, 400)
          const key = await encryptionKey()
          if (!key) return json({ error: 'BYOK encryption is not configured' }, 503)
          let input: unknown
          try { input = await limitedJson(request) } catch { return json({ error: 'Invalid JSON' }, 400) }
          if (!validGeneration(input)
            || (provider === 'gemini' && (input.model.includes('/') || input.model.includes(':'))))
            return json({ error: 'Invalid generation input' }, 400)
          const policies = await sql`SELECT daily_request_limit, max_input_chars, max_output_tokens
            FROM core.byok_policies WHERE organization_id = ${organizationId}`
          const dailyLimit = (policies[0]?.daily_request_limit as number | undefined)
            ?? defaultByokPolicy.dailyRequestLimit
          const maxInputChars = (policies[0]?.max_input_chars as number | undefined)
            ?? defaultByokPolicy.maxInputChars
          const maxOutputTokens = (policies[0]?.max_output_tokens as number | undefined)
            ?? defaultByokPolicy.maxOutputTokens
          const requestedOutputTokens = input.maxOutputTokens ?? maxOutputTokens
          if (input.messages.reduce((size, message) => size + message.content.length, 0) > maxInputChars
            || requestedOutputTokens > maxOutputTokens)
            return json({ error: 'BYOK policy limit exceeded' }, 400)
          const rows = await sql`SELECT encode(ciphertext, 'hex') AS ciphertext,
              encode(nonce, 'hex') AS nonce FROM core.byok_credentials
            WHERE organization_id = ${organizationId} AND provider = ${provider}`
          if (!rows.length) return json({ error: 'Credential not found' }, 404)
          const apiKey = await decryptCredential(key, organizationId, provider,
            rows[0].ciphertext as string, rows[0].nonce as string)
          const reserved = await sql`INSERT INTO core.byok_daily_usage
              (organization_id, usage_day, requests)
            SELECT ${organizationId}, (now() AT TIME ZONE 'UTC')::date, 1
            WHERE ${dailyLimit} > 0
            ON CONFLICT (organization_id, usage_day) DO UPDATE SET
              requests = core.byok_daily_usage.requests + 1
            WHERE core.byok_daily_usage.requests < ${dailyLimit}
            RETURNING requests`
          if (!reserved.length) {
            await sql`INSERT INTO core.audit_logs
              (organization_id, actor_id, action, resource_type, resource_id, outcome)
              VALUES (${organizationId}, ${actorId}, 'byok.generate.limit', 'byok_provider', ${provider}, 'denied')`
            return json({ error: 'Daily BYOK request limit reached' }, 429)
          }
          const result = await generateWithProvider(provider, apiKey,
            { ...input, maxOutputTokens: requestedOutputTokens })
          await sql`INSERT INTO core.audit_logs(organization_id, actor_id, action, resource_type, resource_id, outcome)
            VALUES (${organizationId}, ${actorId}, 'byok.generate', 'byok_provider', ${provider},
              ${result.ok ? 'success' : 'failure'})`
          if (!result.ok) return json({ error: 'Provider request failed', providerStatus: result.status }, 502)
          return json({ provider, model: input.model, text: result.text, usage: result.usage })
        }
        return json({ error: 'Route not found' }, 404)
      }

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
        let checkoutProductId: string | null = null
        if (action === 'checkout') {
          if (typeof input.priceId !== 'string' || !/^[0-9a-f-]{36}$/.test(input.priceId))
            return json({ error: 'Invalid price' }, 400)
          const prices = await sql`SELECT bp.provider_price_id, pv.product_id FROM core.billing_prices bp
            JOIN core.plan_versions pv ON pv.id = bp.plan_version_id
            WHERE bp.id = ${input.priceId} AND bp.provider = 'stripe' AND bp.active = true`
          if (!prices.length) return json({ error: 'Price not found' }, 404)
          providerPriceId = prices[0].provider_price_id as string
          checkoutProductId = prices[0].product_id as string
          const existing = await sql`SELECT 1 FROM core.subscriptions s
            JOIN core.billing_prices bp ON bp.id = s.billing_price_id
            JOIN core.plan_versions pv ON pv.id = bp.plan_version_id
            WHERE s.organization_id = ${organizationId}
              AND pv.product_id = ${checkoutProductId}
              AND s.status IN ('incomplete', 'trialing', 'active', 'past_due', 'unpaid', 'paused')
            LIMIT 1`
          if (existing.length) return json({ error: 'An existing subscription must be managed through the billing portal' }, 409)
          const reserved = await sql`INSERT INTO core.checkout_reservations
              (organization_id, product_id, idempotency_key, return_origin, expires_at)
            VALUES (${organizationId}, ${checkoutProductId}, ${key}, ${input.returnOrigin}, now() + interval '26 hours')
            ON CONFLICT (organization_id, product_id) DO UPDATE SET
              idempotency_key = EXCLUDED.idempotency_key,
              return_origin = EXCLUDED.return_origin,
              checkout_url = NULL,
              expires_at = EXCLUDED.expires_at,
              created_at = now()
            WHERE core.checkout_reservations.expires_at <= now()
            RETURNING product_id`
          if (!reserved.length) {
            const attempt = await sql`SELECT idempotency_key, return_origin, checkout_url
              FROM core.checkout_reservations
              WHERE organization_id = ${organizationId} AND product_id = ${checkoutProductId}`
            if (attempt[0]?.idempotency_key !== key
              || attempt[0]?.return_origin !== input.returnOrigin)
              return json({ error: 'Checkout already in progress for this product' }, 409)
            if (attempt[0].checkout_url) return json({ url: attempt[0].checkout_url })
            // Retry the same Stripe idempotency key after an interrupted first request.
            // Stripe will return the original Checkout session if it was created.
          }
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
        const saved = await sql`UPDATE core.checkout_reservations
          SET checkout_url = ${session.url}
          WHERE organization_id = ${organizationId}
            AND product_id = ${checkoutProductId}
            AND idempotency_key = ${key} AND return_origin = ${input.returnOrigin}
            AND expires_at > now()
          RETURNING product_id`
        if (!saved.length) return json({ error: 'Checkout reservation expired' }, 409)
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

