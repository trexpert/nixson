import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// Source safeguards complement backend behavioral tests in the dependency-free
// frontend test suite. Browser interactions still need a React/browser runtime.
test('one-time WireGuard credentials have no persistent storage or retrieval path', async () => {
  const peers = await readFile(new URL('../src/components/wireguard-peers.tsx', import.meta.url), 'utf8');
  const dialog = await readFile(new URL('../src/components/wireguard-credentials.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(peers + dialog, /localStorage|sessionStorage|console\.(log|debug)|indexedDB/);
  assert.match(peers, /credentials && <WireGuardCredentials|credentials && \(/);
  assert.match(peers, /onClose=\{\(\) => setCredentials\(null\)\}/);
  assert.match(dialog, /if \(used.current\) return/);
  assert.match(dialog, /URL.revokeObjectURL/);
  assert.match(dialog, /disabled=\{downloaded\}/);
});

test('peer workflow explains delayed authorization and protects mutations during deployment', async () => {
  const peers = await readFile(new URL('../src/components/wireguard-peers.tsx', import.meta.url), 'utf8');
  assert.match(peers, /take effect only\s+after successful deployment/);
  assert.match(peers, /if \(busy \|\| disabled\) return/);
  assert.match(peers, /confirm\(/);
  assert.match(peers, /Automatic Nixson peer/);
});
