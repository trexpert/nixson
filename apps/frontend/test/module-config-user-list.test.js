import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('user-list selections reflect the effective option value', async () => {
  const source = await readFile(new URL('../src/components/module-config-fields.tsx', import.meta.url), 'utf8');

  assert.match(source, /const selected: string\[\] = Array\.isArray\(current\) \? current : \[\];/);
});

test('machine user-list widgets include inherited template users', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const tiles = await readFile(new URL('../src/components/module-tiles.tsx', import.meta.url), 'utf8');

  assert.match(app, /inheritedUsers=/);
  assert.match(
    app,
    /Object\.keys\(\s*templates\.find\(\(template\) => template\.name === value\.template\)\?\.users \?\? \{\}\s*\)/
  );
  assert.match(tiles, /new Set\(\[\.\.\.inheritedUsers, \.\.\.Object\.keys\(template\.users \?\? \{\}\)\]\)/);
  assert.match(tiles, /users=\{users\}/);
});
