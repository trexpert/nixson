import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the shared dialog has a close icon and optional backdrop dismissal', async () => {
  const source = await readFile(new URL('../src/components/dialog.tsx', import.meta.url), 'utf8');

  assert.match(source, /aria-label="Close dialog"/);
  assert.match(source, /closeOnBackdropClick = false/);
  assert.match(source, /closeOnBackdropClick && event\.target === event\.currentTarget/);
});
