import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('machine modules include inherited template modules', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const tiles = await readFile(new URL('../src/components/module-tiles.tsx', import.meta.url), 'utf8');

  assert.match(app, /templates\.find\(\(template\) => template\.name === value\.template\)\?\.modules/);
  assert.match(tiles, /const enabled = enabledModules\.includes\(storedId\) \|\| inherited/);
  assert.match(tiles, /inherited \? <MaterialIcon name="sync" \/>/);
  assert.match(tiles, /disabled=\{disabled \|\| inherited\}/);
});
