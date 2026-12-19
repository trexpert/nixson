import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('inventory selections use accent text without selected-area backgrounds', async () => {
  const navigation = await readFile(new URL('../src/components/inventory-navigation.tsx', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const selectedItemRule = styles.match(/\.tree-items button\.selected\s*\{([^}]*)\}/)?.[1];

  assert.doesNotMatch(navigation, /tree-group-heading.*active/);
  assert.match(selectedItemRule ?? '', /color:\s*var\(--accent\)/);
  assert.doesNotMatch(selectedItemRule ?? '', /background:/);
});

test('inventory entries are presented as a compact indented sublist', async () => {
  const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const itemRule = styles.match(/\.tree-items button\s*\{([^}]*)\}/)?.[1];
  const primaryNavItemRule = styles.match(/\.primary-nav \.tree-items button\s*\{([^}]*)\}/)?.[1];

  assert.match(itemRule ?? '', /min-height:\s*26px/);
  assert.match(itemRule ?? '', /padding:\s*3px 9px 3px 36px/);
  assert.match(itemRule ?? '', /line-height:\s*1\.2/);
  assert.match(primaryNavItemRule ?? '', /text-transform:\s*none/);
});

test('inventory add buttons stay centered and retain a distinct hover target', async () => {
  const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const addButtonRule = styles.match(/\.primary-nav \.tree-add\s*\{([^}]*)\}/)?.[1];
  const addButtonHoverRule = styles.match(/\.primary-nav \.tree-add:hover:not\(:disabled\)\s*\{([^}]*)\}/)?.[1];

  assert.match(addButtonRule ?? '', /padding-inline:\s*0/);
  assert.match(addButtonHoverRule ?? '', /background:\s*var\(--accent-soft\)/);
});
