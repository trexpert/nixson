import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

// Provider responses are local stubs: these regressions never contact an identity provider.
test('OIDC fails closed on partial configuration and validates signed token claims', async () => {
  const originalAuthority = process.env.VITE_OIDC_AUTHORITY;
  const originalClient = process.env.VITE_OIDC_CLIENT_ID;
  const originalFetch = globalThis.fetch;
  let instance = 0;
  const load = () => import(`../src/auth.js?security-test=${instance++}`);
  try {
    delete process.env.VITE_OIDC_AUTHORITY;
    delete process.env.VITE_OIDC_CLIENT_ID;
    await (await load()).authenticate({ headers: {} });
    process.env.VITE_OIDC_AUTHORITY = 'https://issuer.example';
    await assert.rejects(load(), /Set both/);
    delete process.env.VITE_OIDC_AUTHORITY;
    process.env.VITE_OIDC_CLIENT_ID = 'nixson';
    await assert.rejects(load(), /Set both/);
    process.env.VITE_OIDC_AUTHORITY = 'https://issuer.example';
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'local-key' };
    globalThis.fetch = async (url) => ({
      ok: true,
      json: async () =>
        url.endsWith('/.well-known/openid-configuration')
          ? { jwks_uri: 'https://issuer.example/keys' }
          : { keys: [jwk] },
    });
    const { authenticate } = await load();
    const token = (overrides = {}, algorithm = 'RS256', signer = privateKey) => {
      const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const data = `${encode({ alg: algorithm, kid: jwk.kid })}.${encode({
        iss: 'https://issuer.example',
        aud: 'nixson',
        exp: Math.floor(Date.now() / 1000) + 60,
        ...overrides,
      })}`;
      return `${data}.${crypto.sign('RSA-SHA256', Buffer.from(data), signer).toString('base64url')}`;
    };
    const request = (value) => ({ headers: { authorization: `Bearer ${value}` } });
    await authenticate(request(token()));
    await authenticate(request(token({ aud: ['other', 'nixson'] })));
    for (const claims of [
      { aud: 'other', azp: 'nixson' },
      { aud: undefined, azp: 'nixson' },
      { iss: 'https://other.example' },
      { exp: 0 },
      { exp: 'invalid' },
      { nbf: Math.floor(Date.now() / 1000) + 3600 },
    ]) {
      await assert.rejects(authenticate(request(token(claims))), { status: 401 });
    }
    await assert.rejects(authenticate(request(token({}, 'none'))), { status: 401 });
    const otherKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    await assert.rejects(authenticate(request(token({}, 'RS256', otherKey))), { status: 401 });
    await assert.rejects(authenticate({ headers: {} }), { status: 401 });
    await assert.rejects(authenticate(request('malformed')), { status: 401 });
  } finally {
    if (originalAuthority === undefined) delete process.env.VITE_OIDC_AUTHORITY;
    else process.env.VITE_OIDC_AUTHORITY = originalAuthority;
    if (originalClient === undefined) delete process.env.VITE_OIDC_CLIENT_ID;
    else process.env.VITE_OIDC_CLIENT_ID = originalClient;
    globalThis.fetch = originalFetch;
  }
});
