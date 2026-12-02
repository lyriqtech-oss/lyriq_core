const { test } = require('node:test');
const assert = require('node:assert/strict');
const { verifyIdentity } = require('../dist/identity.js');

test('verifies signature, issuer, audience, role and expiration', async () => {
  const { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } = await import('jose');
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const publicJwk = await exportJWK(publicKey);
  const keys = createLocalJWKSet({ keys: [{ ...publicJwk, kid: 'test' }] });
  const issuer = 'https://example.supabase.co/auth/v1';
  const token = async (claims = {}, expires = '5m') => new SignJWT({ role: 'authenticated', ...claims })
    .setProtectedHeader({ alg: 'ES256', kid: 'test' })
    .setIssuer(issuer).setAudience('authenticated').setSubject('user-1').setIssuedAt().setExpirationTime(expires).sign(privateKey);
  assert.deepEqual(await verifyIdentity(`Bearer ${await token()}`, keys, issuer, 'authenticated'), { issuer, subject: 'user-1' });
  await assert.rejects(verifyIdentity(`Bearer ${await token()}`, keys, 'https://wrong.example', 'authenticated'));
  await assert.rejects(verifyIdentity(`Bearer ${await token()}`, keys, issuer, 'other'));
  await assert.rejects(verifyIdentity(`Bearer ${await token({ role: 'anon' })}`, keys, issuer, 'authenticated'));
  await assert.rejects(verifyIdentity(`Bearer ${await token({}, '-1s')}`, keys, issuer, 'authenticated'));
  await assert.rejects(verifyIdentity('Bearer invalid', keys, issuer, 'authenticated'));
});
