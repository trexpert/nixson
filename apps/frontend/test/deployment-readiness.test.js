import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('deployment actions are always enabled', async () => {
  const view = await readFile(new URL('../src/components/deployment-view.tsx', import.meta.url), 'utf8');

  assert.match(view, /function deploymentRepositoryReady\([^)]*\) \{\s+return true;/);
  assert.doesNotMatch(view, /repository\.operation === 'idle'/);
  assert.doesNotMatch(view, /repository\.branch === 'main'/);
  assert.doesNotMatch(view, /repository\.localCommit === repository\.remoteCommit/);
  assert.doesNotMatch(view, /repository\.state === 'clean'/);
  assert.doesNotMatch(view, /disabled=\{disabled \|\| !deploymentReady\}/);
});

test('repository Apply uses inventory changes including deployment configuration', async () => {
  const controls = await readFile(new URL('../src/components/repository-controls.tsx', import.meta.url), 'utf8');

  assert.match(controls, /!busy && \(repository\.inventoryChanges \|\| repository\.state === 'ahead'\)/);
  assert.match(controls, /disabled=\{!canApply\}/);
});
