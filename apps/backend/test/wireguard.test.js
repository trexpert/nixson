import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { readVault, writeVault } from '../src/vault.js';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WireGuardService, keypair, clientConfig, validateSettings, digest } from '../src/wireguard.js';
import { WireGuardInventory, effectiveWireGuard } from '../src/wireguard-inventory.js';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-wg-test-'));
  const commands = [];
  const options = {
    storage: path.join(root, 'keys'),
    repositoryRoot: path.join(root, 'repo'),
    repositoryId: 'local-test',
    exec: async (command, args) => {
      commands.push([command, ...args]);
      return { stdout: command === 'ip' && args[0] === '-j' ? '[]' : '' };
    },
  };
  const service = new WireGuardService(options);
  t.after(async () => {
    await service.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const keys = await service.identities('host');
  const settings = {
    enable: true,
    interface: 'wg0',
    serverIPv4: '10.20.30.1',
    managementIPv4: '10.20.30.10',
    endpoint: 'host.example.test',
    port: 51820,
    sshUser: 'root',
    sshPort: 22,
    privateKeyFile: '/var/lib/wireguard/privatekey',
    serverPublicKey: keys.server.publicKey,
    managementPublicKey: keys.management.publicKey,
    peers: [{ ip: '10.20.30.10', pubkey: keys.management.publicKey }],
  };
  return { root, service, options, commands, keys, settings };
}

test('infrastructure identities survive concurrent enrollment, restart and reinstall with restrictive modes', async (t) => {
  const { service, options, keys, settings } = await fixture(t);
  const pairs = await Promise.all(Array.from({ length: 8 }, () => service.identities('host')));
  for (const pair of pairs) assert.deepEqual(pair, keys);
  const restarted = new WireGuardService(options);
  assert.deepEqual(await restarted.identities('host', settings), keys);
  assert.notDeepEqual(await service.identities('other'), keys);
  assert.equal((await fs.stat(service.directory('host'))).mode & 0o777, 0o700);
  assert.equal((await fs.stat(path.join(service.directory('host'), 'identity.json'))).mode & 0o777, 0o600);
});

test('missing or corrupt established identities require backup restoration without exposing key content', async (t) => {
  const { service, settings } = await fixture(t);
  const file = path.join(service.directory('host'), 'identity.json');
  await fs.writeFile(file, 'secret-malformed-content');
  await assert.rejects(
    service.identities('host', settings),
    (error) => /Restore/.test(error.message) && !error.message.includes('secret-malformed-content')
  );
  await fs.rm(file);
  await assert.rejects(service.identities('host', settings), /Restore/);
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
});

test('key volume cannot be inside checkout and symlink identity files are rejected', async (t) => {
  assert.throws(() => new WireGuardService({ storage: '/repo/keys', repositoryRoot: '/repo' }), /outside/);
  const { service, settings, root } = await fixture(t);
  const file = path.join(service.directory('host'), 'identity.json');
  await fs.rename(file, path.join(root, 'original'));
  await fs.symlink(path.join(root, 'original'), file);
  await assert.rejects(service.identities('host', settings), /Restore/);
});

test('staging contains only the server key, uses restrictive permissions and preserves volume keys after cleanup', async (t) => {
  const { service, settings, keys } = await fixture(t);
  const root = await service.stage('host', settings);
  const file = path.join(root, settings.privateKeyFile);
  assert.equal(await fs.readFile(file, 'utf8'), `${keys.server.privateKey}\n`);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.equal((await fs.stat(path.dirname(file))).mode & 0o777, 0o700);
  assert.equal((await fs.stat(path.join(root, 'var/lib'))).mode & 0o777, 0o755);
  await service.unstage(root);
  await assert.rejects(fs.access(root), { code: 'ENOENT' });
  assert.deepEqual(await service.identities('host', settings), keys);
  const stale = await service.stage('host', settings);
  await service.initialize();
  await assert.rejects(fs.access(stale), { code: 'ENOENT' });
});

test('address, port, endpoint and staging destination validation rejects invalid configurations', async (t) => {
  const { settings } = await fixture(t);
  for (const change of [
    { serverIPv4: '10.20.30.0' },
    { managementIPv4: '10.20.31.10' },
    { managementIPv4: settings.serverIPv4 },
    { interface: 'bad/interface' },
    { peers: [null] },
    { port: 65536 },
    { sshPort: 0 },
    { endpoint: 'host\nPrivateKey=bad' },
    { sshUser: '-root' },
    { privateKeyFile: '/etc/shadow' },
    { privateKeyFile: '/var/lib/wg/../shadow' },
    { peers: [...settings.peers, settings.peers[0]] },
    { peers: [{ ip: '10.20.31.11', pubkey: keypair().publicKey }] },
  ])
    assert.throws(() => validateSettings({ ...settings, ...change }));
});

test('one-time client configuration matches the server and IPv4 route model', async (t) => {
  const { settings } = await fixture(t);
  const pair = keypair();
  const config = clientConfig(settings, pair, '10.20.30.11');
  for (const text of [
    pair.privateKey,
    settings.serverPublicKey,
    'Address = 10.20.30.11/32',
    'AllowedIPs = 10.20.30.0/24',
    'Endpoint = host.example.test:51820',
    'PersistentKeepalive = 25',
  ])
    assert.ok(config.includes(text));
  assert.ok(
    clientConfig({ ...settings, endpoint: '2001:db8::1' }, pair, '10.20.30.11').includes(
      'Endpoint = [2001:db8::1]:51820'
    )
  );
});

test('installed connection survives restart with pending address, endpoint, port and SSH changes', async (t) => {
  const { service, options, settings, commands } = await fixture(t);
  await service.markInstalled('host', settings);
  const desired = {
    ...settings,
    managementIPv4: '10.20.30.20',
    serverIPv4: '10.20.30.2',
    port: 51821,
    endpoint: 'new.example.test',
    sshUser: 'admin',
    sshPort: 2222,
  };
  const restarted = new WireGuardService(options);
  const installed = await restarted.installed('host');
  assert.notEqual(digest(installed), digest(desired));
  assert.equal(await restarted.connect('host', installed), 'root@10.20.30.1:22');
  assert.ok(commands.some((args) => args.includes('10.20.30.10/32')));
  assert.ok(commands.some((args) => args.includes('host.example.test:51820')));
  assert.ok(!commands.some((args) => args.includes('10.20.30.20/32')));
  await service.markInstalled('host', desired);
  assert.deepEqual(await restarted.installed('host'), desired);
  await restarted.close();
});

test('tunnel setup does not pass private material in argv and cleans temporary key files', async (t) => {
  const { service, settings, commands, keys } = await fixture(t);
  await service.connect('host', settings);
  assert.ok(!JSON.stringify(commands).includes(keys.management.privateKey));
  assert.ok(commands.some((args) => args.join(' ').includes('route add 10.20.30.1/32')));
  assert.deepEqual(
    (await fs.readdir(service.directory('host'))).filter((file) => file.startsWith('tunnel-')),
    []
  );
  await service.close();
  assert.ok(commands.some((args) => args.join(' ').includes('link delete')));
});

test('existing owned tunnels reconnect on the first attempt using detailed interface aliases', async (t) => {
  const { service, settings, commands } = await fixture(t);
  const name = `nx${service.id('host').slice(0, 12)}`;
  let existing;
  service.exec = async (command, args) => {
    commands.push([command, ...args]);
    if (args.includes('address') && args.includes('show')) {
      const links = existing ? [{ ...existing }] : [];
      if (!args.includes('-details')) links.forEach((link) => delete link.ifalias);
      return { stdout: JSON.stringify(links) };
    }
    if (args.includes('route') && args.includes('show')) {
      return { stdout: JSON.stringify(existing ? [{ dst: `${settings.serverIPv4}/32`, dev: name }] : []) };
    }
    if (args.includes('alias')) existing.ifalias = args.at(-1);
    if (args.includes('link') && args.includes('add')) existing = { ifname: name };
    if (args.includes('delete')) existing = undefined;
    return { stdout: '' };
  };
  await service.connect('host', settings);
  assert.equal(await service.connect('host', settings), 'root@10.20.30.1:22');
  assert.equal(service.tunnels.get('host'), name);
  assert.equal(commands.filter((args) => args.includes('delete')).length, 1);
  await service.initialize();
  assert.equal(existing, undefined);
  assert.equal(commands.filter((args) => args.includes('delete')).length, 2);
});

test('foreign interfaces and overlapping routes fail without deleting foreign resources', async (t) => {
  const { service, settings, commands } = await fixture(t);
  service.exec = async (command, args) => {
    commands.push([command, ...args]);
    return {
      stdout: args.includes('address')
        ? JSON.stringify([{ ifname: `nx${service.id('host').slice(0, 12)}`, ifalias: 'foreign' }])
        : '[]',
    };
  };
  await assert.rejects(service.connect('host', settings), /another application/);
  assert.ok(!commands.some((args) => args.includes('delete')));
  service.exec = async (_, args) => ({ stdout: args[1] === 'route' ? '[{"dst":"10.20.0.0/16","dev":"other"}]' : '[]' });
  await assert.rejects(service.connect('host', settings), /existing route/);
});

test('failed tunnel setup removes its own interface and temporary key', async (t) => {
  const { service, settings, commands } = await fixture(t);
  const exec = service.exec;
  service.exec = async (command, args, options) => {
    if (command === 'wg') throw new Error('private subprocess output');
    return exec(command, args, options);
  };
  await assert.rejects(
    service.connect('host', settings),
    (error) => !error.message.includes('private subprocess output')
  );
  assert.ok(commands.some((args) => args.includes('delete')));
  assert.ok(!(await fs.readdir(service.directory('host'))).some((file) => file.startsWith('tunnel-')));
});

async function inventoryFixture(t) {
  const fixtureValue = await fixture(t);
  const { service, settings } = fixtureValue;
  let machine = { template: 'base', 'mod-wireguard': { enable: true, serverIPv4: settings.serverIPv4 } };
  const imported = { ip: '10.20.30.12', pubkey: keypair().publicKey };
  const template = { modules: ['net/wireguard'], 'mod-wireguard': { peers: [imported] } };
  let deployments = [{ machine: 'host', target: 'root@rescue.example.test:22' }];
  const inventory = new WireGuardInventory({
    service,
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
  await inventory.setup('host', settings);
  return { ...fixtureValue, inventory, imported, saved: () => ({ machine, deployments }) };
}

test('peer add/renew/revoke/remove preserves imported and protected peers and stores no user secrets', async (t) => {
  const { inventory, imported, saved, service } = await inventoryFixture(t);
  const added = await inventory.mutate('host', 'add', { name: 'Alice', ip: '10.20.30.11' });
  assert.ok(added.privateKey && added.config);
  assert.ok(!JSON.stringify(saved()).includes(added.privateKey));
  assert.ok(
    !(await fs.readFile(path.join(service.directory('host'), 'identity.json'), 'utf8')).includes(added.privateKey)
  );
  const view = await inventory.view('host');
  const peer = view.wireguard.userPeers[0];
  assert.ok(view.peers.some((entry) => entry.pubkey === imported.pubkey));
  assert.ok(!JSON.stringify(view).includes(added.privateKey));
  await assert.rejects(inventory.mutate('host', 'remove', { id: view.wireguard.managementPublicKey }), /not found/);
  const renewed = await inventory.mutate('host', 'renew', { id: peer.id });
  assert.notEqual(renewed.privateKey, added.privateKey);
  assert.ok(!(await inventory.view('host')).peers.some((entry) => entry.pubkey === peer.pubkey));
  await inventory.mutate('host', 'revoke', { id: peer.id });
  assert.equal((await inventory.view('host')).wireguard.userPeers[0].revoked, true);
  await inventory.mutate('host', 'remove', { id: peer.id });
  assert.equal((await inventory.view('host')).wireguard.userPeers.length, 0);
  assert.equal((await inventory.view('host')).peers.length, 2);
});

test('pending status advances only when successful installation is recorded', async (t) => {
  const { inventory, service } = await inventoryFixture(t);
  assert.equal((await inventory.view('host')).state, 'not installed');
  await service.markInstalled('host', await inventory.desired('host'));
  assert.equal((await inventory.view('host')).state, 'deployed');
  await inventory.mutate('host', 'add', { name: 'New user', ip: '10.20.30.11' });
  assert.equal((await inventory.view('host')).state, 'pending');
  assert.equal((await service.installed('host')).peers.length, 2);
});

test('duplicate addresses and names are rejected before writing public state', async (t) => {
  const { inventory, saved } = await inventoryFixture(t);
  const before = JSON.stringify(saved());
  await assert.rejects(inventory.mutate('host', 'add', { name: 'Conflict', ip: '10.20.30.10' }), /unique/);
  assert.equal(JSON.stringify(saved()), before);
  await inventory.mutate('host', 'add', { name: 'Alice', ip: '10.20.30.11' });
  await assert.rejects(inventory.mutate('host', 'add', { name: 'Alice', ip: '10.20.30.13' }), /already exists/);
});

test('effective settings follow template, machine and wrapped custom overrides', () => {
  const peers = [{ ip: '10.20.30.12', pubkey: keypair().publicKey }];
  const result = effectiveWireGuard(
    { 'mod-wireguard': { port: 51821 }, custom: { 'mod-wireguard.peers': { value: peers, priority: 'force' } } },
    { modules: ['net/wireguard'], 'mod-wireguard': { enable: true, port: 51820, serverIPv4: '10.20.30.1' } }
  );
  assert.equal(result.port, 51821);
  assert.deepEqual(result.peers, peers);
});

test('setup preserves peers inherited through custom configuration', async (t) => {
  const { service, settings } = await fixture(t);
  const imported = { ip: '10.20.30.12', pubkey: keypair().publicKey };
  let machine = { template: 'base' };
  const template = {
    modules: ['net/wireguard'],
    custom: { 'mod-wireguard': { enable: true, serverIPv4: settings.serverIPv4, peers: [imported] } },
  };
  let deployments = [{ machine: 'host', target: 'root@rescue:22' }];
  const inventory = new WireGuardInventory({
    service,
    readMachine: async () => structuredClone(machine),
    readTemplate: async () => structuredClone(template),
    readDeployments: async () => structuredClone(deployments),
    writeMachine: async (_, value) => {
      machine = value;
    },
    writeDeployments: async (value) => {
      deployments = value;
    },
  });
  await inventory.setup('host', settings);
  await inventory.mutate('host', 'add', { name: 'Alice', ip: '10.20.30.11' });
  assert.ok((await inventory.desired('host')).peers.some((peer) => peer.pubkey === imported.pubkey));
  assert.equal((await inventory.desired('host')).peers.length, 3);
});

test('concurrent service instances cannot replace an infrastructure identity', async (t) => {
  const { options } = await fixture(t);
  const services = Array.from({ length: 5 }, () => new WireGuardService(options));
  const pairs = await Promise.all(services.map((service) => service.identities('new-host')));
  for (const pair of pairs) assert.deepEqual(pair, pairs[0]);
});

test('startup removes only interfaces owned by this repository and stale private staging', async (t) => {
  const { service, settings, commands, keys } = await fixture(t);
  const staging = await service.stage('host', settings);
  const ownedName = `nx${service.id('host').slice(0, 12)}`;
  service.exec = async (command, args) => {
    commands.push([command, ...args]);
    return {
      stdout:
        args[0] === '-j'
          ? JSON.stringify([
              { ifname: ownedName, ifalias: `${service.owner}${service.id('host')}` },
              { ifname: 'wg-foreign', ifalias: 'some-other-app' },
            ])
          : '',
    };
  };
  await service.initialize();
  assert.ok(commands.some((args) => args.includes('delete') && args.includes(ownedName)));
  assert.ok(!commands.some((args) => args.includes('delete') && args.includes('wg-foreign')));
  await assert.rejects(fs.access(staging), { code: 'ENOENT' });
  assert.deepEqual(await service.identities('host', settings), keys);
});

test('metadata write failure restores public machine settings and returns no credential', async (t) => {
  const { inventory, saved } = await inventoryFixture(t);
  const before = JSON.stringify(saved());
  inventory.writeDeployments = async () => {
    throw new Error('disk full');
  };
  await assert.rejects(inventory.mutate('host', 'add', { name: 'Alice', ip: '10.20.30.11' }), /disk full/);
  assert.equal(JSON.stringify(saved()), before);
});

test('disabled WireGuard needs no identities or staging', async (t) => {
  const { service } = await fixture(t);
  service.identities = async () => {
    throw new Error('must not read keys');
  };
  const inventory = new WireGuardInventory({
    service,
    readMachine: async () => ({ template: 'base' }),
    readTemplate: async () => ({ modules: [] }),
    readDeployments: async () => [{ machine: 'legacy', target: 'root@host:22' }],
  });
  assert.equal(await inventory.desired('legacy'), null);
});

test('ordinary direct and custom peer lists are both preserved, while force replaces them', () => {
  const direct = { ip: '10.20.30.12', pubkey: keypair().publicKey };
  const custom = { ip: '10.20.30.13', pubkey: keypair().publicKey };
  const template = {
    modules: ['net/wireguard'],
    'mod-wireguard': { peers: [direct] },
    custom: { 'mod-wireguard.peers': [custom] },
  };
  assert.deepEqual(effectiveWireGuard({}, template).peers, [direct, custom]);
  assert.deepEqual(
    effectiveWireGuard(
      {
        custom: { 'mod-wireguard.peers': { value: [custom], priority: 'force' } },
      },
      template
    ).peers,
    [custom]
  );
});

test('deployment SSH changes update installed and desired settings and roll back failed saves', async (t) => {
  const { service, settings, keys } = await fixture(t);
  await service.markInstalled('host', settings);
  let previous = [{ machine: 'host', target: 'root@1.2.3.4:22', wireguard: { ...settings } }];
  for (const [target, sshUser, sshPort] of [
    ['admin@1.2.3.4:22', 'admin', 22],
    ['admin@1.2.3.4:2222', 'admin', 2222],
    ['operator@1.2.3.4:2200', 'operator', 2200],
  ]) {
    const before = await service.installed('host');
    const next = () => [{ ...previous[0], target }];
    await assert.rejects(
      service.moveDeploymentTargets(previous, next(), async () => {
        throw new Error('save failed');
      }),
      /save failed/
    );
    assert.deepEqual(await service.installed('host'), before);
    assert.deepEqual(previous[0].wireguard, before);
    const entries = next();
    await service.moveDeploymentTargets(previous, entries, async () => {
      assert.equal(entries[0].wireguard.sshUser, sshUser);
      assert.equal(entries[0].wireguard.sshPort, sshPort);
    });
    const expected = { ...before, sshUser, sshPort };
    assert.deepEqual(await service.installed('host'), expected);
    assert.deepEqual(entries[0].wireguard, expected);
    assert.deepEqual(await service.identities('host', expected), keys);
    previous = entries;
  }
});

test('deployment IP changes move credentials and endpoints, reject collisions and roll back failed saves', async (t) => {
  const { service, settings, keys } = await fixture(t);
  const from = '1.2.3.4';
  const to = '5.6.7.8';
  const dir = service.directory('host');
  const contents = {
    'host.key': keys.server.privateKey,
    'host.pub': keys.server.publicKey,
    'nixson.key': keys.management.privateKey,
    'nixson.pub': keys.management.publicKey,
    conf: `Endpoint = ${from}:51820\n`,
  };
  for (const [suffix, content] of Object.entries(contents))
    await fs.writeFile(
      path.join(dir, suffix === 'conf' ? `${from.replaceAll('.', '-')}.conf` : `${from}_${suffix}`),
      content,
      { mode: 0o600 }
    );
  await service.markInstalled('host', { ...settings, endpoint: from });
  const previous = [{ machine: 'host', target: `root@${from}:22`, wireguard: { endpoint: from } }];
  const next = () => [{ ...previous[0], target: `admin@${to}:2222` }];
  const otherDir = service.directory('other');
  await service.privateDirectory(otherDir);
  const collision = path.join(otherDir, `${to}_host.pub`);
  await fs.writeFile(collision, 'occupied');
  let saved = false;
  await assert.rejects(
    service.moveDeploymentTargets(previous, next(), async () => {
      saved = true;
    }),
    /already has/
  );
  assert.equal(saved, false);
  await fs.rm(collision);
  await assert.rejects(
    service.moveDeploymentTargets(previous, next(), async () => {
      throw new Error('save failed');
    }),
    /save failed/
  );
  assert.equal(await fs.readFile(path.join(dir, `${from}_host.key`), 'utf8'), keys.server.privateKey);
  assert.equal((await service.installed('host')).endpoint, from);
  const entries = next();
  await service.moveDeploymentTargets(previous, entries, async () => {
    saved = true;
  });
  assert.equal(saved, true);
  assert.equal(entries[0].wireguard.endpoint, to);
  assert.equal((await service.installed('host')).endpoint, to);
  assert.equal((await service.installed('host')).sshUser, 'admin');
  assert.equal((await service.installed('host')).sshPort, 2222);
  assert.equal(entries[0].wireguard.sshUser, 'admin');
  assert.equal(entries[0].wireguard.sshPort, 2222);
  for (const [suffix, content] of Object.entries(contents)) {
    await assert.rejects(
      fs.stat(path.join(dir, suffix === 'conf' ? `${from.replaceAll('.', '-')}.conf` : `${from}_${suffix}`)),
      { code: 'ENOENT' }
    );
    assert.equal(
      await fs.readFile(
        path.join(dir, suffix === 'conf' ? `${to.replaceAll('.', '-')}.conf` : `${to}_${suffix}`),
        'utf8'
      ),
      content.replace(from, to)
    );
    assert.equal(
      (await fs.stat(path.join(dir, suffix === 'conf' ? `${to.replaceAll('.', '-')}.conf` : `${to}_${suffix}`))).mode &
        0o777,
      0o600
    );
  }
  assert.deepEqual(await service.identities('host', { ...settings, endpoint: to }), keys);
});

test('setup script writes IP-based configuration names within the interface limit', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-wg-script-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bin = path.join(root, 'bin');
  await fs.mkdir(bin);
  await fs.writeFile(path.join(bin, 'wg'), '#!/bin/sh\nprintf "test-key\\n"\n', { mode: 0o700 });
  const run = promisify(execFile);
  const script = fileURLToPath(new URL('../src/scripts/setup-wireguard.sh', import.meta.url));
  for (const endpoint of ['1.2.3.4', '255.255.255.255']) {
    const storage = path.join(root, endpoint);
    await run('bash', [script, storage, endpoint, '10.73.0.1', '51820'], {
      env: { PATH: `${bin}:${process.env.PATH}` },
    });
    const name = endpoint.replaceAll('.', '-');
    assert.ok(name.length <= 15);
    assert.match(name, /^[0-9-]+$/);
    const file = path.join(storage, `${name}.conf`);
    assert.ok((await fs.readFile(file, 'utf8')).includes(`Endpoint = ${endpoint}:51820`));
    assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
    assert.deepEqual(
      (await fs.readdir(storage)).filter((entry) => entry.endsWith('.conf')),
      [`${name}.conf`]
    );
  }
});

test('client CLI prints a configuration once and persists only public peer data', async (t) => {
  const { options, saved } = await inventoryFixture(t);
  const inventoryRoot = path.join(options.repositoryRoot, 'inventory');
  await fs.mkdir(path.join(inventoryRoot, 'machines'), { recursive: true });
  await fs.mkdir(path.join(inventoryRoot, 'templates'), { recursive: true });
  await fs.writeFile(path.join(inventoryRoot, 'machines/host.json'), JSON.stringify(saved().machine));
  await fs.writeFile(path.join(inventoryRoot, 'templates/base.json'), JSON.stringify({ modules: ['net/wireguard'] }));
  await fs.writeFile(path.join(inventoryRoot, 'deployment.json'), JSON.stringify(saved().deployments));
  const vaultFile = path.join(inventoryRoot, 'vault.json');
  await writeVault(vaultFile, {}, 'vault-password');
  const run = (command, args) =>
    new Promise((resolve, reject) => {
      const child = spawn(command, args, { env: {}, stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) =>
        code === 0 ? resolve({ stdout, stderr }) : reject(Object.assign(new Error(stderr), { stdout, stderr }))
      );
      child.stdio[3].end('vault-password');
    });
  const args = [
    fileURLToPath(new URL('../src/scripts/add-wireguard-client.js', import.meta.url)),
    options.repositoryRoot,
    options.storage,
    options.repositoryId,
    'host',
    'Laptop',
    '10.20.30.11',
  ];
  const { stdout, stderr } = await run(process.execPath, args);
  assert.equal(stderr, '');
  assert.match(stdout, /\[Interface\]/);
  const privateKey = /PrivateKey = (.+)/.exec(stdout)[1];
  const machine = await fs.readFile(path.join(inventoryRoot, 'machines/host.json'), 'utf8');
  const deployments = await fs.readFile(path.join(inventoryRoot, 'deployment.json'), 'utf8');
  assert.ok(!machine.includes(privateKey));
  assert.ok(!deployments.includes(privateKey));
  assert.ok(!(await fs.readFile(vaultFile, 'utf8')).includes(privateKey));
  const vault = await readVault(vaultFile, 'vault-password');
  assert.ok(!JSON.stringify(vault).includes(privateKey));
  assert.deepEqual(await fs.readdir(options.storage), []);
  assert.ok(JSON.parse(machine)['mod-wireguard'].peers.some((peer) => peer.ip === '10.20.30.11'));
  await assert.rejects(run(process.execPath, args), (error) => {
    assert.equal(error.stdout, '');
    return /Peer name already exists/.test(error.stderr);
  });
});

test('forget deletes only the selected machine keys and installed state and tolerates missing storage', async (t) => {
  const { service, keys, settings } = await fixture(t);
  const other = await service.identities('other');
  await service.markInstalled('host', settings);
  await service.forget('host');
  assert.equal(await service.installed('host'), null);
  await service.forget('host');
  assert.deepEqual(await service.identities('other'), other);
  assert.notDeepEqual(await service.identities('host'), keys);
});

test('saved setup identities support IP endpoints and staging before Anywhere', async (t) => {
  const { service, keys, settings } = await fixture(t);
  settings.endpoint = '1.2.3.4';
  assert.deepEqual(await service.identities('host', settings), keys);
  const staging = await service.stage('host', settings);
  assert.equal(await fs.readFile(path.join(staging, settings.privateKeyFile), 'utf8'), `${keys.server.privateKey}\n`);
  await assert.rejects(service.identities('host', { ...settings, serverPublicKey: keypair().publicKey }), /Restore/);
});
