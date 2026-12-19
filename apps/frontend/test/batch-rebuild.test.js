import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const view = await readFile(new URL('../src/components/deployment-view.tsx', import.meta.url), 'utf8');

function selectBatch(confirm, setVault) {
  const body = view.match(
    /onClick=\{\(\) => \{\n(\s+const selected = visibleDeployments[\s\S]*?)\n            \}\}/
  )[1];
  return new Function('visibleDeployments', 'selectedMachines', 'confirm', 'setVault', body)(
    ['first', 'second', 'unselected'].map((machine) => ({ deployment: { machine } })),
    ['first', 'second'],
    confirm,
    setVault
  );
}

test('bulk rebuild confirms all selected machines once and cancellation stops the flow', () => {
  const prompts = [];
  let vault = null;
  selectBatch(
    (message) => {
      prompts.push(message);
      return false;
    },
    (value) => {
      vault = value;
    }
  );
  assert.deepEqual(prompts, ['Rebuild ALL 2 selected machines?\nfirst, second']);
  assert.equal(vault, null);
  selectBatch(
    () => true,
    (value) => {
      vault = value;
    }
  );
  assert.deepEqual(vault.machines, ['first', 'second']);
});

test('accepted bulk rebuild opens a running console without another confirmation or status request', async () => {
  const body = view
    .slice(view.indexOf('    if (action ==='), view.indexOf('\n  function confirmAnywhere'))
    .replace(/\n  \}\n$/, '')
    .replace('api<{ id: string }>', 'api')
    .replace('const next: DeploymentOperation', 'const next');
  const requests = [];
  const updates = [];
  const start = new Function(
    'api',
    'confirm',
    'setVault',
    'setSelectedMachines',
    'setLogs',
    'setOperation',
    'onOperationChange',
    `return async function(action, deployment, credentials, machines) {${body}}`
  )(
    async (path, options) => {
      requests.push({ path, body: JSON.parse(options.body) });
      return { id: 'batch-id' };
    },
    () => assert.fail('Batch was already confirmed'),
    (value) => updates.push(['vault', value]),
    () => {},
    (value) => updates.push(['logs', value]),
    (value) => updates.push(['operation', value]),
    () => {}
  );
  await start('rebuild', { machine: 'first' }, { vaultPassword: '' }, ['first', 'second']);
  assert.deepEqual(requests, [
    { path: '/deployment/rebuild', body: { vaultPassword: '', machines: ['first', 'second'] } },
  ]);
  assert.deepEqual(updates.slice(0, 2), [
    ['vault', null],
    ['logs', []],
  ]);
  assert.equal(updates[2][1].id, 'batch-id');
  assert.equal(updates[2][1].state, 'running');
  assert.equal(updates[2][1].machine, 'first, second');
});
