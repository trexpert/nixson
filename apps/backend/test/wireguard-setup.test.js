import test from 'node:test';
import assert from 'node:assert/strict';
import { WireGuardInventory } from '../src/wireguard-inventory.js';
import { clientConfig, keypair } from '../src/wireguard.js';

function fixture(machineOptions = {}, templateOptions = {}) {
  let machine = { template: 'base', ...machineOptions };
  const template = {
    modules: ['net/wireguard'],
    'mod-wireguard': { enable: true },
    ...templateOptions,
  };
  let deployments = [{ machine: 'host' }];
  const keys = { server: keypair(), management: keypair() };
  const inventory = new WireGuardInventory({
    service: { identities: async () => keys, installed: async () => null },
    readMachine: async () => structuredClone(machine),
    readTemplate: async () => structuredClone(template),
    readDeployments: async () => structuredClone(deployments),
    writeMachine: async (_, value) => {
      machine = structuredClone(value);
    },
    writeDeployments: async (value) => {
      deployments = structuredClone(value);
    },
  });
  return { inventory, saved: () => ({ machine, deployments }) };
}

const connection = {
  endpoint: '1.2.3.4',
  managementIPv4: '10.73.0.10',
  sshUser: 'root',
  sshPort: 22,
};

for (const [label, machine, template] of [
  ['missing server address', {}, {}],
  ['previous server address', { 'mod-wireguard': { serverIPv4: '1.2.3.4' } }, {}],
  ['inherited custom address', {}, { custom: { 'mod-wireguard': { serverIPv4: '10.0.0.2' } } }],
  ['machine custom address', { custom: { 'mod-wireguard.serverIPv4': { value: '10.0.0.2', priority: 'force' } } }, {}],
]) {
  test(`setup derives and persists server .1 with ${label}`, async () => {
    const { inventory, saved } = fixture(machine, template);
    await inventory.setup('host', connection);
    const desired = await inventory.desired('host');
    assert.equal(desired.serverIPv4, '10.73.0.1');
    assert.equal(saved().machine['mod-wireguard'].serverIPv4, '10.73.0.1');
    assert.equal(desired.managementIPv4, '10.73.0.10');
    assert.equal(desired.endpoint, '1.2.3.4');
    assert.equal(desired.peers[0].ip, '10.73.0.10');
    const config = clientConfig(desired, keypair(), '10.73.0.11');
    assert.match(config, /Endpoint = 1\.2\.3\.4:51820/);
    assert.match(config, /AllowedIPs = 10\.73\.0\.0\/24/);
  });
}

test('setup rejects invalid or reserved management addresses without saving', async () => {
  const { inventory, saved } = fixture();
  const before = structuredClone(saved());
  for (const managementIPv4 of [undefined, 123, 'invalid', '::1', '10.73.0.0', '10.73.0.1', '10.73.0.255']) {
    await assert.rejects(inventory.setup('host', { ...connection, managementIPv4 }));
    assert.deepEqual(saved(), before);
  }
});

test('Anywhere derives settings from module and target, replacing only the reserved management peer', async () => {
  let machine = {
    template: 'base',
    'mod-wireguard': {
      enable: true,
      serverIPv4: '10.73.0.1',
      peers: [
        { ip: '10.73.0.10', pubkey: keypair().publicKey },
        { ip: '10.73.0.11', pubkey: keypair().publicKey },
      ],
    },
  };
  let deployments = [{ machine: 'host', target: 'root@1.2.3.4:2222' }];
  let generations = 0;
  const inventory = new WireGuardInventory({
    service: {
      generate: async () => {
        generations++;
        return { server: keypair(), management: keypair() };
      },
      installed: async () => null,
    },
    readMachine: async () => structuredClone(machine),
    readTemplate: async () => ({ modules: ['net/wireguard'] }),
    readDeployments: async () => structuredClone(deployments),
    writeMachine: async (_, value) => {
      machine = structuredClone(value);
    },
    writeDeployments: async (value) => {
      deployments = structuredClone(value);
    },
  });
  const first = await inventory.prepareAnywhere('host');
  assert.equal(first.endpoint, '1.2.3.4');
  assert.equal(first.managementIPv4, '10.73.0.10');
  assert.equal(first.sshPort, 2222);
  assert.equal(first.peers.length, 2);
  assert.equal(first.peers[0].ip, '10.73.0.11');
  const second = await inventory.prepareAnywhere('host');
  assert.notEqual(second.serverPublicKey, first.serverPublicKey);
  assert.equal(generations, 2);
  machine['mod-wireguard'].peers = [];
  const empty = await inventory.prepareAnywhere('host');
  assert.equal(empty.peers.length, 1);
  assert.equal(empty.peers[0].ip, '10.73.0.10');
  assert.equal(generations, 3);
});

test('forget removes managed peers and metadata without reading missing keys, allowing a new subnet', async () => {
  const manual = { ip: '10.73.0.20', pubkey: keypair().publicKey };
  const { inventory, saved } = fixture({ 'mod-wireguard': { peers: [manual] } });
  await inventory.setup('host', connection);
  await inventory.mutate('host', 'add', { name: 'client', ip: '10.73.0.11' });
  let forgotten = false;
  inventory.service.disconnect = async () => {};
  inventory.service.forget = async () => {
    forgotten = true;
  };
  inventory.service.identities = async () => {
    throw new Error('missing keys');
  };
  await inventory.forget('host');
  assert.equal(forgotten, true);
  assert.equal(saved().deployments[0].wireguard, undefined);
  assert.deepEqual(saved().machine['mod-wireguard'].peers, [manual]);
  // Explicitly configured peers remain under the user's control.
  saved().machine['mod-wireguard'].peers = [];
  inventory.service.identities = async () => ({ server: keypair(), management: keypair() });
  await inventory.setup('host', { ...connection, managementIPv4: '10.99.0.10' });
  assert.equal((await inventory.desired('host')).managementIPv4, '10.99.0.10');
});

test('saved setup rejects repeat requests before reading keys or changing inventory', async () => {
  const { inventory, saved } = fixture();
  await inventory.setup('host', connection);
  const before = structuredClone(saved());
  inventory.service.identities = async () => {
    assert.fail('repeat setup must not read stored keys');
  };
  for (const input of [connection, { ...connection, managementIPv4: '10.99.0.10' }]) {
    await assert.rejects(inventory.setup('host', input), {
      status: 409,
      message: 'Forget WireGuard setup before configuring it again',
    });
    assert.deepEqual(saved(), before);
  }
});

test('first rebuild prepares missing setup but preserves saved identities on retries', async () => {
  const { inventory, saved } = fixture();
  saved().deployments[0].target = 'root@1.2.3.4:22';
  saved().machine['mod-wireguard'] = { serverIPv4: '10.73.0.1' };
  let generations = 0;
  inventory.service.generate = async () => {
    generations++;
    return { server: keypair(), management: keypair() };
  };
  const first = await inventory.prepareRebuild('host');
  const second = await inventory.prepareRebuild('host');
  assert.deepEqual(second, first);
  assert.equal(generations, 1);
});
