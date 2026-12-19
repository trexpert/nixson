import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('machine details expose tabbed user and categorized module configuration UI', async () => {
  const source = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');

  assert.match(source, /role="tablist" aria-label="Configuration sections"/);
  assert.match(source, />\s*User Management\s*<\/button>/);
  assert.match(source, /label: 'Hypervisor'/);
  assert.match(source, /label: 'FS-Type'/);
  assert.match(source, /label: 'Networking'/);
  assert.match(source, /label: 'Features'/);
  assert.match(source, /subject=\{machineDetail \? 'machine' : 'template'\}/);
  assert.match(source, /configurationTab === 'users' \? \(/);
  assert.match(source, /<ModuleTiles/);
  assert.match(source, /aria-label="Configuration editor view"/);
  assert.match(source, /<div className="editor-head-title">[\s\S]*<div className="editor-toolbar">/);
});

test('users and modules use the shared split view', async () => {
  const users = await readFile(new URL('../src/components/user-management.tsx', import.meta.url), 'utf8');
  const modules = await readFile(new URL('../src/components/module-tiles.tsx', import.meta.url), 'utf8');

  assert.match(users, /<SplitView className="user-workspace">/);
  assert.match(modules, /<SplitView className="module-workspace">/);
  assert.doesNotMatch(users, /<Dialog/);
});
