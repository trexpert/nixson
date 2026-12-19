import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WireGuardService, keypair } from '../src/wireguard.js';
import { VaultWireGuardService } from '../src/wireguard-vault.js';
import { readVault, writeVault, validateSecrets } from '../src/vault.js';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-wg-vault-'));
  const options = {
    storage: path.join(root, 'keys'),
    repositoryRoot: path.join(root, 'repo'),
    repositoryId: 'local-test',
    vaultFile: path.join(root, 'repo', 'inventory', 'vault.json'),
    exec: async () => ({ stdout: '[]' }),
  };
  await writeVault(options.vaultFile, { $repository: { sshKeyPassword: 'ssh-passphrase' } }, 'password');
  const service = new VaultWireGuardService(options);
  t.after(async () => {
    await service.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  return { root, options, service };
}

test('legacy keys and installed state migrate only after authenticating and restore without the volume', async (t) => {
  const { options, service } = await fixture(t);
  const legacy = new WireGuardService(options);
  const keys = await legacy.identities('host');
  const installed = {
    serverIPv4: '10.20.30.1',
    serverPublicKey: keys.server.publicKey,
    managementPublicKey: keys.management.publicKey,
  };
  await legacy.markInstalled('host', installed);
  await assert.rejects(
    service.withUnlocked('wrong', () => assert.fail()),
    /Could not unlock vault/
  );
  assert.deepEqual(await legacy.identities('host'), keys);
  await service.withUnlocked('password', async () => {
    assert.deepEqual(await service.identities('host'), keys);
    assert.deepEqual(await service.installed('host'), installed);
    await assert.rejects(fs.access(legacy.directory('host')), { code: 'ENOENT' });
  });
  assert.deepEqual(await fs.readdir(options.storage), []);
  const encrypted = await fs.readFile(options.vaultFile, 'utf8');
  assert.ok(!encrypted.includes(keys.server.privateKey));
  assert.ok(!encrypted.includes(keys.management.privateKey));
  await fs.rm(options.storage, { recursive: true });
  const restarted = new VaultWireGuardService(options);
  await restarted.withUnlocked('password', async () => {
    assert.deepEqual(await restarted.identities('host', installed), keys);
    assert.deepEqual(await restarted.installed('host'), installed);
  });
  assert.equal((await readVault(options.vaultFile, 'password')).$repository.sshKeyPassword, 'ssh-passphrase');
});

test('one unlock checkpoints multiple machines and cleans up after failure', async (t) => {
  const { options, service } = await fixture(t);
  let keys;
  let runtime;
  await assert.rejects(service.identities('host'), /Unlock the vault/);
  await assert.rejects(
    service.withUnlocked('password', async () => {
      runtime = service.storage;
      keys = await service.identities('host');
      await service.identities('other');
      const saved = await readVault(options.vaultFile, 'password');
      assert.ok(saved[service.vaultEntry].files.includes(keys.server.privateKey));
      assert.equal((await fs.stat(path.join(service.directory('host'), 'identity.json'))).mode & 0o777, 0o600);
      await assert.rejects(
        service.withUnlocked('password', () => {}),
        /Another WireGuard/
      );
      throw new Error('deployment failed');
    }),
    /deployment failed/
  );
  await assert.rejects(fs.access(runtime), { code: 'ENOENT' });
  assert.equal(service.unlocked, false);
  assert.equal(service.persist, undefined);
  await assert.rejects(service.identities('host'), /Unlock the vault/);
  await service.withUnlocked('password', async () => assert.deepEqual(await service.identities('host'), keys));
});

test('custom configurations survive password rotation and can be removed from the vault', async (t) => {
  const { service, options } = await fixture(t);
  const config = `[Interface]
PrivateKey = ${keypair().privateKey}
Address = 10.73.0.2/32
[Peer]
PublicKey = ${keypair().publicKey}
Endpoint = vpn.example.test:51820
AllowedIPs = 192.168.50.0/24
`;
  let id;
  await service.withUnlocked('password', async () => {
    id = await service.saveCustom(config);
  });
  const vault = await readVault(options.vaultFile, 'password');
  await writeVault(options.vaultFile, vault, 'new-password');
  await service.withUnlocked('new-password', async () => {
    assert.equal(await service.readPrivate(path.join(service.directory(`custom:${id}`), 'custom.conf')), config);
    await service.removeCustom(id);
  });
  assert.equal((await readVault(options.vaultFile, 'new-password'))[service.vaultEntry].files, '{}');
});

test('vault file paths reject traversal and legacy symlinks leave the vault unchanged', async (t) => {
  const { service, options, root } = await fixture(t);
  assert.throws(
    () => validateSecrets({ [service.vaultEntry]: { files: JSON.stringify({ '../escape': 'key' }) } }),
    /Invalid/
  );
  const legacy = new WireGuardService(options);
  await legacy.identities('host');
  const file = path.join(legacy.directory('host'), 'identity.json');
  await fs.rename(file, path.join(root, 'original'));
  await fs.symlink(path.join(root, 'original'), file);
  const before = await fs.readFile(options.vaultFile, 'utf8');
  await assert.rejects(service.withUnlocked('password', () => assert.fail()));
  assert.equal(await fs.readFile(options.vaultFile, 'utf8'), before);
  assert.equal((await fs.lstat(file)).isSymbolicLink(), true);
});

test('conflicting legacy data is preserved and stale plaintext is removed at startup without unlocking', async (t) => {
  const { service, options } = await fixture(t);
  await service.withUnlocked('password', () => service.identities('host'));
  const before = await fs.readFile(options.vaultFile, 'utf8');
  const legacy = new WireGuardService(options);
  const conflictingKeys = await legacy.identities('host');
  await assert.rejects(
    service.withUnlocked('password', () => assert.fail()),
    /conflicts with the vault/
  );
  assert.deepEqual(await legacy.identities('host'), conflictingKeys);
  assert.equal(await fs.readFile(options.vaultFile, 'utf8'), before);
  const stale = path.join(options.storage, 'unlock-ABC123');
  await fs.mkdir(stale);
  await fs.writeFile(path.join(stale, 'private-key'), 'stale-private-key');
  await service.initialize();
  await assert.rejects(fs.access(stale), { code: 'ENOENT' });
  assert.deepEqual(await legacy.identities('host'), conflictingKeys);
  assert.equal(service.unlocked, false);
});
