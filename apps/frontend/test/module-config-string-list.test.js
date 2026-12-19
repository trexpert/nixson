import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('string-list fields preserve editable newlines while focused', async () => {
  const source = await readFile(new URL('../src/components/string-list-field.tsx', import.meta.url), 'utf8');

  assert.match(source, /value=\{draft\}/);
  assert.match(source, /setDraft\(event\.target\.value\)/);
  assert.match(source, /onChange\(parse\(event\.target\.value\)\)/);
  assert.match(source, /onBlur=/);
});
