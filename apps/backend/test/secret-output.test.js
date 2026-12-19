import assert from 'node:assert/strict';
import test from 'node:test';
import { secretOutput } from '../src/secret-output.js';

test('echoed credentials are redacted at every possible chunk boundary', () => {
  const password = 'special $ password';
  const value = `before ${password} after ${password}\n`;
  for (let split = 0; split <= value.length; split++) {
    const redact = secretOutput(new Set([password]));
    assert.equal(
      redact(value.slice(0, split)) + redact(value.slice(split)) + redact('', true),
      'before [redacted] after [redacted]\n'
    );
  }
});

test('interactive credentials can be registered before synchronous PTY echo', () => {
  const secrets = new Set();
  const redact = secretOutput(secrets);
  assert.equal(redact('Password: '), 'Password: ');
  secrets.add('secret');
  assert.equal(redact('sec'), '');
  assert.equal(redact('ret\n'), '[redacted]\n');
  assert.equal(redact('prefix sec') + redact('', true), 'prefix [redacted]');
});
