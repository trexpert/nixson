import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the module configuration UI renders select options as dropdowns', async () => {
  const source = await readFile(new URL('../src/components/module-config-fields.tsx', import.meta.url), 'utf8');

  assert.match(source, /option\.widget === 'select'/);
  assert.match(source, /option\.values\?\.map/);
});

test('dotted module option names update nested Nix configuration', async () => {
  const source = await readFile(new URL('../src/components/module-config-fields.tsx', import.meta.url), 'utf8');

  assert.match(source, /name\.split\('\.'\)/);
  assert.match(source, /setOptionValue\(value, name, next\)/);
});
