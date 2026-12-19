import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('OIDC uses PKCE and sends bearer tokens to API requests and event streams', async () => {
  const auth = await readFile(new URL('../src/auth.ts', import.meta.url), 'utf8');
  const api = await readFile(new URL('../src/api.ts', import.meta.url), 'utf8');

  assert.match(auth, /code_challenge_method: 'S256'/);
  assert.match(auth, /grant_type: 'authorization_code'/);
  assert.match(auth, /grant_type: 'refresh_token'/);
  assert.match(api, /authorization: `Bearer \$\{token\}`/);
  assert.match(api, /apiEventSource/);
});
