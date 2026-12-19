import assert from 'node:assert/strict';
import test from 'node:test';
import { publicError, validateRequestOrigin } from '../src/http-security.js';

test('same-origin proxy and CLI requests work; foreign and opaque origins are rejected', () => {
  for (const origin of [undefined, 'https://nixson.example']) {
    assert.doesNotThrow(() => validateRequestOrigin({ headers: { host: 'nixson.example', origin } }));
  }
  for (const origin of ['https://attacker.example', 'null', 'broken', 'https://nixson.example:444']) {
    assert.throws(() => validateRequestOrigin({ headers: { host: 'nixson.example', origin } }), { status: 403 });
  }
  assert.throws(
    () => validateRequestOrigin({ headers: { host: 'nixson.example', 'sec-fetch-site': 'cross-site' } }),
    { status: 403 }
  );
});

test('internal command errors do not disclose stderr or credentials to API callers', () => {
  assert.equal(publicError(new Error('Command failed: tool --password secret')), 'Internal server error');
  assert.equal(publicError({ status: 500, message: 'secret' }), 'Internal server error');
  assert.equal(publicError({ status: 400, message: 'Invalid name' }), 'Invalid name');
});
