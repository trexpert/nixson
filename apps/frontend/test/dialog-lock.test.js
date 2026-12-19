import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

async function source(name) {
  return readFile(new URL(`../src/components/${name}`, import.meta.url), 'utf8');
}

for (const name of ['deployment-view.tsx', 'pubkeys-view.tsx']) {
  test(`${name} keeps an open dialog locked while deploying`, async () => {
    const view = await source(name);
    assert.match(view, /submitDisabled=\{(?:\n\s*)?disabled \|\|/);
    assert.match(view, /submitDisabledTitle=\{disabled \? 'Deployment in progress' : undefined\}/);
  });
}

test('the shared dialog exposes the lock reason on Save', async () => {
  const dialog = await source('dialog.tsx');
  assert.match(dialog, /title=\{submitDisabled \? submitDisabledTitle : undefined\}/);
  assert.match(dialog, /disabled=\{submitDisabled\}/);
});

test('notifications are dismissible and use the top layer', async () => {
  const notifications = await source('notifications.tsx');
  assert.match(notifications, /popover="manual"/);
  assert.match(notifications, /showPopover\(\)/);
  assert.match(notifications, /onDismissError/);
  assert.match(notifications, /onDismissMessage/);
});
