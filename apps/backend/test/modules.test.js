import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { listModules, sortModuleIds } from '../src/modules.js';

async function fixture(files) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-modules-'));
  await Promise.all(Object.entries(files).map(([name, content]) => fs.writeFile(path.join(directory, name), content)));
  return directory;
}

test('listModules excludes inventory.nix', async (t) => {
  const directory = await fixture({
    'inventory.nix': '{ }',
    'apparmor.nix': '{ }',
  });
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  assert.deepEqual(await listModules(directory), [{ id: 'apparmor', configured: false, options: {}, source: '{ }' }]);
});

test('listModules only provides a builder from a same-named JSON file', async (t) => {
  const directory = await fixture({
    'docker.nix': 'options.mod-docker.enable = {};',
    'docker.json': JSON.stringify({
      enable: {
        type: 'bool',
        widget: 'checkbox',
        label: 'Enable Docker',
        default: true,
      },
    }),
    'apparmor.nix': 'options.mod-apparmor.enable = {};',
    'ignored.json': '{}',
  });
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  assert.deepEqual(await listModules(directory), [
    {
      id: 'apparmor',
      configured: false,
      options: {},
      source: 'options.mod-apparmor.enable = {};',
    },
    {
      id: 'docker',
      configured: true,
      options: {
        enable: {
          type: 'bool',
          widget: 'checkbox',
          label: 'Enable Docker',
          default: true,
        },
      },
      source: 'options.mod-docker.enable = {};',
    },
  ]);
});

test('listModules removes an optional module prefix from field names', async (t) => {
  const directory = await fixture({
    'firewall.nix': '{ }',
    'firewall.json': JSON.stringify({
      'mod-firewall.enable': { widget: 'checkbox', default: false },
    }),
  });
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const [module] = await listModules(directory);
  assert.deepEqual(module.options, {
    enable: { widget: 'checkbox', default: false },
  });
});

test('listModules sorts by lowercase id regardless of directory order', async (t) => {
  const directory = await fixture({
    'Zebra.nix': '{ }',
    'apple.nix': '{ }',
    'banana.nix': '{ }',
  });
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const modules = await listModules(directory);
  assert.deepEqual(
    modules.map((module) => module.id),
    ['apple', 'banana', 'Zebra']
  );
});

test('sortModuleIds sorts case-insensitively without mutating input', () => {
  const input = ['Zebra', 'apple', 'banana'];
  assert.deepEqual(sortModuleIds(input), ['apple', 'banana', 'Zebra']);
  assert.deepEqual(input, ['Zebra', 'apple', 'banana']);
});
