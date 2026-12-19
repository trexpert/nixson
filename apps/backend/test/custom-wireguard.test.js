import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCustomWireGuard } from '../src/custom-wireguard.js';
import { WireGuardService, keypair } from '../src/wireguard.js';

const privateKey = keypair().privateKey;
const publicKey = keypair().publicKey;
const config = `[Interface]
PrivateKey = ${privateKey}
Address = 10.73.0.2/32
[Peer]
PublicKey = ${publicKey}
Endpoint = vpn.example.test:51820
AllowedIPs = 192.168.50.0/24, fd00:50::/64
PersistentKeepalive = 25
`;

test('custom config parses destination routes and rejects hooks, defaults and malformed settings', () => {
  assert.deepEqual(parseCustomWireGuard(config).routes, ['192.168.50.0/24', 'fd00:50::/64']);
  for (const invalid of [
    config + 'PostUp = touch /tmp/hook\n',
    config.replace('192.168.50.0/24', '0.0.0.0/0'),
    config.replace('10.73.0.2/32', '10.73.0.2/99'),
    config.replace(':51820', ':99999'),
    config.replace(privateKey, 'secret'),
    config + '[Peer]\n',
    config + 'PublicKey = invalid\n',
  ]) {
    assert.throws(
      () => parseCustomWireGuard(invalid),
      (error) => error.status === 400 && !error.message.includes(privateKey)
    );
  }
});

test('custom config accepts optional MTU and rejects invalid MTU values', () => {
  assert.equal(parseCustomWireGuard(config).mtu, undefined);
  assert.equal(parseCustomWireGuard(config.replace('[Peer]', 'MTU = 1280\n[Peer]')).mtu, '1280');
  for (const mtu of ['0', '67', '65536', '-1', '1280.5', '1280 extra']) {
    assert.throws(() => parseCustomWireGuard(config.replace('[Peer]', `MTU = ${mtu}\n[Peer]`)), {
      status: 400,
    });
  }
});

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-custom-wg-'));
  const commands = [];
  let links = [];
  const service = new WireGuardService({
    storage: path.join(root, 'keys'),
    repositoryRoot: path.join(root, 'repo'),
    repositoryId: 'custom-test',
    exec: async (command, args) => {
      commands.push([command, ...args]);
      return { stdout: command === 'ip' && args[0] === '-j' ? JSON.stringify(links) : '' };
    },
  });
  t.after(async () => {
    await service.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  return {
    service,
    commands,
    setLinks: (value) => {
      links = value;
    },
  };
}

test('custom secrets persist privately, connect once and are removed explicitly', async (t) => {
  const { service, commands, setLinks } = await fixture(t);
  const id = await service.saveCustom(config);
  assert.ok(!id.includes(privateKey));
  const dir = service.directory(`custom:${id}`);
  assert.equal((await fs.stat(path.join(dir, 'custom.conf'))).mode & 0o777, 0o600);
  assert.equal((await fs.stat(dir)).mode & 0o777, 0o700);
  await service.connectCustom(id);
  assert.ok(commands.some((args) => args.includes('192.168.50.0/24')));
  assert.ok(commands.some((args) => args.includes('-6') && args.includes('fd00:50::/64')));
  assert.ok(!JSON.stringify(commands).includes(privateKey));
  assert.deepEqual(await fs.readdir(dir), ['custom.conf']);
  const name = service.tunnels.get(`custom:${id}`);
  setLinks([{ ifname: name, ifalias: `${service.owner}${service.id(`custom:${id}`)}` }]);
  const before = commands.length;
  await service.connectCustom(id);
  assert.equal(commands.length, before + 1);
  await service.removeCustom(id);
  await assert.rejects(fs.stat(path.join(dir, 'custom.conf')), { code: 'ENOENT' });
});

test('custom connection applies configured MTU before bringing the interface up', async (t) => {
  const { service, commands } = await fixture(t);
  const id = await service.saveCustom(config.replace('[Peer]', 'MTU = 1280\n[Peer]'));
  await service.connectCustom(id);
  const name = service.tunnels.get(`custom:${id}`);
  const mtuIndex = commands.findIndex((args) => args.includes('mtu'));
  assert.deepEqual(commands[mtuIndex], ['ip', 'link', 'set', 'dev', name, 'mtu', '1280']);
  assert.ok(commands.findIndex((args) => args.at(-1) === 'up') > mtuIndex);
});

test('custom connection refuses foreign interfaces and cleans up after setup failure', async (t) => {
  const { service, setLinks } = await fixture(t);
  const id = await service.saveCustom(config);
  await service.initialize();
  setLinks([{ ifname: `nx${service.id(`custom:${id}`).slice(0, 12)}`, ifalias: 'someone-else' }]);
  await assert.rejects(service.connectCustom(id), /another application/);
  setLinks([]);
  const command = service.command.bind(service);
  service.command = async (name, args) => {
    if (name === 'wg') throw new Error('setup failed');
    return command(name, args);
  };
  await assert.rejects(service.connectCustom(id), /setup failed/);
  assert.equal(service.tunnels.size, 0);
  assert.deepEqual(await fs.readdir(service.directory(`custom:${id}`)), ['custom.conf']);
});

test('saved custom connection can be established by a new service instance', async (t) => {
  const { service } = await fixture(t);
  const id = await service.saveCustom(config);
  const restarted = new WireGuardService({
    storage: service.storage,
    repositoryRoot: path.join(path.dirname(service.storage), 'repo'),
    repositoryId: service.repositoryId,
    exec: service.exec,
  });
  t.after(() => restarted.close());
  await restarted.connectCustom(id);
  assert.ok(restarted.tunnels.has(`custom:${id}`));
});
