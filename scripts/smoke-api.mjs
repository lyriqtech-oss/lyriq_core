const api = process.env.CORE_API_URL?.replace(/\/$/, '');
const supabase = process.env.SUPABASE_URL?.replace(/\/$/, '');
if (!api || !supabase) throw new Error('Set CORE_API_URL and SUPABASE_URL');

async function check(url, expected, headers) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (response.status !== expected) throw new Error(`${new URL(url).pathname}: HTTP ${response.status}, expected ${expected}`);
  return response;
}

await check(`${api}/health/live`, 200);
await check(`${api}/health/ready`, 200);
await check(`${api}/v1/organizations`, 401);
const jwks = await (await check(`${supabase}/auth/v1/.well-known/jwks.json`, 200)).json();
if (!Array.isArray(jwks.keys) || !jwks.keys.some(key => ['RS256', 'ES256'].includes(key.alg))) {
  throw new Error('Supabase Auth has no supported asymmetric signing key');
}
console.log('API health, schema, protected route and Supabase JWKS: OK');

if (process.env.SUPABASE_USER_ACCESS_TOKEN) {
  const response = await check(`${api}/v1/organizations`, 200, { Authorization: `Bearer ${process.env.SUPABASE_USER_ACCESS_TOKEN}` });
  if (!Array.isArray(await response.json())) throw new Error('Organization listing did not return an array');
  console.log('Hosted user authentication and database query: OK');
} else {
  console.log('Hosted user authentication not checked (SUPABASE_USER_ACCESS_TOKEN absent)');
}

