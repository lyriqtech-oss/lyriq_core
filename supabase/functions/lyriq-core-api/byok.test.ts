import { decryptCredential, encryptCredential, generateWithProvider, validGeneration } from './index.ts'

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
})

Deno.test('BYOK accepts bounded text requests only', () => {
  equal(validGeneration({ model: 'gpt-test', messages: [{ role: 'user', content: 'hello' }] }), true)
  equal(validGeneration({ model: 'gpt-test', messages: [{ role: 'system', content: 'only system' }] }), false)
  equal(validGeneration({ model: 'gpt-test', messages: [{ role: 'user', content: 'hello' }], tools: [] }), false)
  equal(validGeneration({ model: 'gpt-test', messages: [{ role: 'user', content: 'hello' }], maxOutputTokens: 5000 }), false)
})

Deno.test('provider adapters send keys only to fixed endpoints', async () => {
  const cases = [
    { provider: 'openai', url: 'https://api.openai.com/v1/chat/completions', header: 'authorization', result: { choices: [{ message: { content: 'ok' } }] } },
    { provider: 'deepseek', url: 'https://api.deepseek.com/chat/completions', header: 'authorization', result: { choices: [{ message: { content: 'ok' } }] } },
    { provider: 'anthropic', url: 'https://api.anthropic.com/v1/messages', header: 'x-api-key', result: { content: [{ type: 'text', text: 'ok' }] } },
    { provider: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent', header: 'x-goog-api-key', result: { candidates: [{ content: { parts: [{ text: 'ok' }] } }] } },
  ] as const
  for (const item of cases) {
    let seen = false
    const transport: typeof fetch = async (input, init) => {
      equal(String(input), item.url)
      const headers = new Headers(init?.headers)
      if (!headers.get(item.header)?.includes('secret-value')) throw new Error('Provider credential not sent')
      const body = JSON.parse(String(init?.body))
      if (body.model !== 'gemini-test' && body.model !== 'test-model') throw new Error('Wrong model')
      seen = true
      return Response.json(item.result)
    }
    const result = await generateWithProvider(item.provider, 'secret-value-123456789',
      { model: item.provider === 'gemini' ? 'gemini-test' : 'test-model', messages: [{ role: 'user', content: 'hello' }] },
      transport)
    equal(seen, true)
    equal(result.text, 'ok')
  }
})
