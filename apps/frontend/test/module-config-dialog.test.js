import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('module configuration edits inline in a stable detail panel', async () => {
  const source = await readFile(new URL('../src/components/module-tiles.tsx', import.meta.url), 'utf8');

  assert.match(source, /className="module-workspace"/);
  assert.match(source, /className="module-config-panel"/);
  assert.match(source, /value=\{template\[`mod-\$\{selectedModule\.id\}`\] \?\? \{\}\}/);
  assert.doesNotMatch(source, /draftConfig/);
});

test('modules without options can be selected while the placeholder remains visible', async () => {
  const source = await readFile(new URL('../src/components/module-tiles.tsx', import.meta.url), 'utf8');

  assert.match(source, /const active = selectedModuleId === module\.id/);
  assert.match(source, /enabled \? setSelectedModuleId\(module\.id\)/);
  assert.match(source, /\{selectedModule\?\.configured &&/);
});
