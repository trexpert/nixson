import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('NixOS Anywhere uses one destructive confirmation dialog', async () => {
  const view = await readFile(new URL('../src/components/deployment-view.tsx', import.meta.url), 'utf8');

  assert.doesNotMatch(view, /prompt\(/);
  assert.doesNotMatch(view, /Deploy \$\{deployment\.machine\} with NixOS Anywhere/);
  assert.match(view, /<MaterialIcon name="warning" \/>/);
  assert.match(view, /`WIPE \$\{anywhereDeployment\.machine\}`/);
  assert.match(view, /submitDanger/);
  assert.match(view, /This will wipe \{anywhereDeployment\?\.machine\}/);
});
