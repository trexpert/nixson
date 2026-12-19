import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const view = await readFile(new URL('../src/components/deployment-view.tsx', import.meta.url), 'utf8');
const body = view.slice(view.indexOf('  const visibleDeployments ='), view.indexOf('  const [vault,'));
const visible = new Function(
  'deployments',
  'machines',
  'machineFilter',
  'templateFilter',
  `${body}\nreturn visibleDeployments;`
);
const deployments = ['other', 'first', 'missing', 'second', 'unassigned'].map((machine) => ({
  machine,
  target: `root@${machine}:22`,
}));
const machines = [
  { name: 'other', template: 'different' },
  { name: 'first', template: 'shared' },
  { name: 'second', template: 'shared' },
  { name: 'unassigned' },
];

test('template deployments follow machine assignments and retain inventory indices for edits', () => {
  assert.deepEqual(visible(deployments, machines, undefined, 'shared'), [
    { deployment: deployments[1], index: 1 },
    { deployment: deployments[3], index: 3 },
  ]);
  assert.deepEqual(visible(deployments, machines, undefined, 'unused'), []);
});

test('global and machine deployment views retain their existing scope', () => {
  assert.equal(visible(deployments, machines).length, deployments.length);
  assert.deepEqual(visible(deployments, machines, 'first'), [{ deployment: deployments[1], index: 1 }]);
});
