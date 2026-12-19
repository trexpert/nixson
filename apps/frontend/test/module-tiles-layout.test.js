import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('modules are displayed one per row', async () => {
  const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const moduleTilesRule = styles.match(/\.module-tiles\s*\{([^}]*)\}/)?.[1];

  assert.match(moduleTilesRule ?? '', /grid-template-columns:\s*minmax\(0, 1fr\)/);
});
