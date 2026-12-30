import api, { configuredOrigins, decryptCredential, encryptCredential, generateWithProvider, validByokPolicy, validGeneration } from './index.ts'

function equal(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
}

Deno.test('BYOK encryption binds a key to its organization and provider', async () => {
  const root = await crypto.subtle.importKey('raw', crypto.getRandomValues(new Uint8Array(32)),
    'AES-GCM', false, ['encrypt', 'decrypt'])
  const saved = await encryptCredential(root, 'org-1', 'openai', 'sk-test-secret-123456')
  equal(await decryptCredential(root, 'org-1', 'openai', saved.ciphertext, saved.nonce), 'sk-test-secret-123456')
  if (saved.ciphertext.includes('sk-test-secret')) throw new Error('Plaintext was stored')
  let failed = false
  try { await decryptCredential(root, 'org-2', 'openai', saved.ciphertext, saved.nonce) }
  catch { failed = true }
  equal(failed, true)
  failed = false
  try { await decryptCredential(root, 'org-1', 'gemini', saved.ciphertext, saved.nonce) }
  catch { failed = true }
  equal(failed, true)
})

Deno.test('BYOK accepts bounded text requests only', () => {
  equal(validGeneration({ model: 'gpt-test', messages: [{ role: 'user', content: 'hello' }] }), true)
  equal(validGeneration({ model: 'gpt-test', messages: [{ role: 'system', content: 'only system' }] }), false)
  equal(validGeneration({ model: 'gpt-test', messages: [{ role: 'user', content: 'hello' }], tools: [] }), false)
  equal(validGeneration({ model: 'gpt-test', messages: [{ role: 'user', content: 'hello' }], maxOutputTokens: 5000 }), false)
})

Deno.test('BYOK policy bounds reject unlimited and malformed budgets', () => {
  equal(validByokPolicy({ dailyRequestLimit: 25, maxInputChars: 8000, maxOutputTokens: 1024 }), true)
  equal(validByokPolicy({ dailyRequestLimit: 0, maxInputChars: 8000, maxOutputTokens: 1024 }), true)
  equal(validByokPolicy({ dailyRequestLimit: 1001, maxInputChars: 8000, maxOutputTokens: 1024 }), false)
  equal(validByokPolicy({ dailyRequestLimit: 25, maxInputChars: 32001, maxOutputTokens: 1024 }), false)
  equal(validByokPolicy({ dailyRequestLimit: 25, maxInputChars: 8000, maxOutputTokens: 4097 }), false)
  equal(validByokPolicy({ dailyRequestLimit: 25, maxInputChars: 8000, maxOutputTokens: 1024, extra: true }), false)
})

Deno.test('provider adapters send keys only to fixed endpoints', async () => {
  const cases = [
    { provider: 'openai', url: 'https://api.openai.com/v1/chat/completions', header: 'authorization', result: { choices: [{ message: { content: 'ok' } }] } },
    { provider: 'deepseek', url: 'https://api.deepseek.com/chat/completions', header: 'authorization', result: { choices: [{ message: { content: 'ok' } }] } },
    { provider: 'groq', url: 'https://api.groq.com/openai/v1/chat/completions', header: 'authorization', result: { choices: [{ message: { content: 'ok' } }] } },
    { provider: 'mistral', url: 'https://api.mistral.ai/v1/chat/completions', header: 'authorization', result: { choices: [{ message: { content: 'ok' } }] } },
    { provider: 'openrouter', url: 'https://openrouter.ai/api/v1/chat/completions', header: 'authorization', result: { choices: [{ message: { content: 'ok' } }] } },
    { provider: 'together', url: 'https://api.together.ai/v1/chat/completions', header: 'authorization', result: { choices: [{ message: { content: 'ok' } }] } },
    { provider: 'perplexity', url: 'https://api.perplexity.ai/orchestrator/v1/chat/completions', header: 'authorization', result: { choices: [{ message: { content: 'ok' } }] } },
    { provider: 'anthropic', url: 'https://api.anthropic.com/v1/messages', header: 'x-api-key', result: { content: [{ type: 'text', text: 'ok' }] } },
    { provider: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent', header: 'x-goog-api-key', result: { candidates: [{ content: { parts: [{ text: 'ok' }] } }] } },
  ] as const
  for (const item of cases) {
    const calls: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
    const transport: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) })
      return Response.json(item.result)
    }
    const result = await generateWithProvider(item.provider, 'secret-value-123456789',
      { model: item.provider === 'gemini' ? 'gemini-test' : 'test-model', messages: [{ role: 'user', content: 'hello' }] },
      transport)
    const observed = calls[0]
    if (!observed) throw new Error('Provider was not called')
    equal(observed.url, item.url)
    if (!observed.headers.get(item.header)?.includes('secret-value')) throw new Error('Provider credential not sent')
    if (item.provider !== 'gemini' && observed.body.model !== 'test-model') throw new Error('Wrong model')
    equal(result.text, 'ok')
  }
})

Deno.test('provider failures do not return their response body or credential', async () => {
  const transport: typeof fetch = async () => Response.json(
    { error: 'secret-value-123456789' }, { status: 401 },
  )
  const result = await generateWithProvider('gemini', 'secret-value-123456789',
    { model: 'gemini-test', messages: [{ role: 'user', content: 'hello' }] }, transport)
  equal(result.ok, false)
  equal(result.status, 401)
  equal(result.text, null)
})

Deno.test('unlisted browser origins are denied preflight while health remains available', async () => {
  const base = 'https://example.test/functions/v1/lyriq-core-api'
  const preflight = await api.fetch(new Request(`${base}/v1/products`, {
    method: 'OPTIONS',
    headers: {
      origin: 'https://app.example.test',
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'authorization,content-type',
    },
  }))
  equal(preflight.status, 403)
  equal(preflight.headers.get('access-control-allow-origin'), null)
  const health = await api.fetch(new Request(`${base}/health/live`))
  equal(health.status, 200)
  equal(health.headers.get('access-control-allow-origin'), null)
})

Deno.test('configured browser and billing origins reject URL decorations and insecure hosts', () => {
  const configured = configuredOrigins([
    'https://agent.lyriq.example', 'https://agent.lyriq.example/billing',
    'https://agent.lyriq.example?next=evil', 'https://user:pass@agent.lyriq.example',
    'http://agent.lyriq.example', 'https://agent.lyriq.example.evil.test',
    'http://localhost:3000', 'http://127.0.0.1:5173', 'not-a-url',
  ].join(','))
  equal(JSON.stringify(configured), JSON.stringify([
    'https://agent.lyriq.example', 'https://agent.lyriq.example.evil.test',
    'http://localhost:3000', 'http://127.0.0.1:5173',
  ]))
  equal(JSON.stringify(configuredOrigins('https://agent.lyriq.example/')), '[]')
})
