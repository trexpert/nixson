import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('random number widgets render a number input and randomize button', async () => {
  const source = await readFile(new URL('../src/components/module-config-fields.tsx', import.meta.url), 'utf8');

  assert.match(source, /option\.widget === 'number-random'/);
  assert.match(source, /api<\{ port: number \}>\('\/random-port'/);
  assert.match(source, /<RandomizeIcon \/>/);
});

test('machine essentials do not contain an SSH port control', async () => {
  const source = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');

  assert.doesNotMatch(source, /id="ssh-port"/);
  assert.doesNotMatch(source, /function randomPort/);
});
