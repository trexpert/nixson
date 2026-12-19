import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('host-key polling detects disappearance using the latest request', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');

  assert.match(app, /currentHostKey = useRef<HostKeyRequest \| null>\(null\)/);
  assert.match(app, /if \(currentHostKey\.current && !next\)/);
  assert.match(app, /currentHostKey\.current = next;\s+setHostKey\(next\)/);
  assert.match(app, /The host-key request ended; the operation was not resumed\./);
});

test('host-key polling ignores disappearance while a local decision is pending', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');

  assert.match(app, /pendingHostKeyDecision = useRef<string \| null>\(null\)/);
  assert.match(app, /pendingHostKeyDecision\.current === currentHostKey\.current\.id\s*\)\s*return/);
  assert.match(app, /pendingHostKeyDecision\.current = hostKey\.id/);
  assert.match(app, /pendingHostKeyDecision\.current = null/);
});

test('a completed decision invalidates stale host-key poll responses', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');

  assert.match(app, /const generation = \+\+hostKeyRefreshGeneration\.current/);
  assert.match(app, /if \(generation !== hostKeyRefreshGeneration\.current\) return/);
  assert.match(app, /hostKeyRefreshGeneration\.current \+= 1/);
});

test('host-key polling is disabled when repository mode is disabled', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');

  assert.match(app, /refreshRepositoryStatus\(\)\s*\.then\(\(next\) => \{\s*if \(next\.enabled\) refreshHostKey\(\)/);
  assert.match(app, /if \(next\.enabled\) refreshHostKey\(\)\.catch\(\(\) => \{\}\);/);
  assert.doesNotMatch(app, /\}\)\s*\.catch\(\(\) => \{\}\);\s*refreshHostKey\(\)\.catch/);
});

test('repository approval responses open the dialog without reporting success', async () => {
  const controls = await readFile(new URL('../src/components/repository-controls.tsx', import.meta.url), 'utf8');

  assert.match(controls, /api<RepositoryOperationResponse>/);
  assert.match(controls, /if \('hostKeyApprovalRequired' in next\)/);
  assert.match(controls, /onHostKeyRequest\(next\.request\);\s*return;/);
});

test('an older host-key poll cannot restore a consumed request', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const body = app.match(/async function refreshHostKey\(\) \{([\s\S]*?)\n  \}/)[1];
  const responses = [];
  const request = { id: 'expired-request' };
  const current = { current: request };
  let displayed = request;
  const refresh = new Function(
    'api',
    'hostKeyRefreshGeneration',
    'currentHostKey',
    'pendingHostKeyDecision',
    'setStatus',
    'setHostKey',
    `return async function () {${body.replace('api<HostKeyRequest | null>', 'api')}}`
  )(
    () => new Promise((resolve) => responses.push(resolve)),
    { current: 0 },
    current,
    { current: null },
    () => {},
    (value) => {
      displayed = value;
    }
  );
  const older = refresh();
  const newer = refresh();
  responses[1](null);
  await newer;
  responses[0](request);
  await older;
  assert.equal(current.current, null);
  assert.equal(displayed, null);
});
