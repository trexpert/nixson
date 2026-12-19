import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('deployment output is neutral and requests passwords in a dialog', async () => {
  const consoleSource = await readFile(new URL('../src/components/deployment-console.tsx', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');

  assert.doesNotMatch(consoleSource, /log\.stream === 'stderr'/);
  assert.doesNotMatch(styles, /\.deployment-console \.error/);
  assert.match(consoleSource, /operation\.secretKind === 'luks'/);
  assert.match(consoleSource, /'LUKS password'/);
  assert.match(consoleSource, /'sudo password'/);
  assert.match(consoleSource, /'SSH key passphrase'/);
  assert.match(consoleSource, /dismissible=\{false\}/);
  assert.match(consoleSource, /open=\{open && operation\.state !== 'waiting-for-host-key'\}/);
  assert.match(consoleSource, /open=\{operation\.state === 'running' && operation\.secretRequired\}/);
  assert.match(consoleSource, /autoComplete="current-password"/);
  assert.match(consoleSource, /title="Remote access denied"/);
  assert.match(consoleSource, /failureReason === 'permission-denied'/);
  assert.match(consoleSource, /NixOS Anywhere was stopped/);
});

test('only active deployment consoles are restored after navigation or refresh', async () => {
  const view = await readFile(new URL('../src/components/deployment-view.tsx', import.meta.url), 'utf8');

  assert.match(view, /if \(!current \|\| !\['running', 'waiting-for-host-key'\]\.includes\(current\.state\)\) return;/);
});
