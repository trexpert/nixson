import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('user dialog exposes the inventory linger option', async () => {
  const source = await readFile(new URL('../src/components/user-management.tsx', import.meta.url), 'utf8');

  assert.match(source, /checked=\{draft\.linger \?\? false\}/);
  assert.match(source, /setDraft\(\{ \.\.\.draft, linger: event\.target\.checked \}\)/);
  assert.match(source, /Enable linger/);
});
