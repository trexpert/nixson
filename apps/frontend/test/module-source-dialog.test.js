import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('module source opens from an eye action in a dialog', async () => {
  const [source, styles] = await Promise.all([
    readFile(new URL('../src/components/module-tiles.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  ]);

  assert.match(source, /name="visibility"/);
  assert.match(source, /aria-label={`View \$\{module\.id\} source`}/);
  assert.match(source, /<code>\{sourceModule\.source\}<\/code>/);
  assert.match(source, /className="module-view-dialog"/);
  assert.match(source, /submitLabel="Close"/);
  assert.match(source, /showCancel=\{false\}/);
  assert.match(source, /closeOnBackdropClick/);
  assert.doesNotMatch(source, /dismissible=\{false\}/);
  assert.match(styles, /\.module-view-dialog\s*{[^}]*width:\s*1000px;[^}]*max-width:\s*90%;[^}]*}/s);
});
