import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('subfolder modules use their folder prefix in template module ids', async () => {
  const [app, moduleTiles] = await Promise.all([
    readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/module-tiles.tsx', import.meta.url), 'utf8'),
  ]);

  assert.match(app, /modulePrefix=\{configurationTab === 'features' \? undefined : configurationTab\}/);
  assert.match(moduleTiles, /modulePrefix \? `\$\{modulePrefix\}\/\$\{id\}` : id/);
  assert.match(moduleTiles, /\[`mod-\$\{id\}`\]/);
});
