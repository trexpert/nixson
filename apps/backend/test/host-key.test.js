import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fingerprint, HostKeyService, knownHostName, parseSshDestination } from '../src/host-key.js';

test('SSH destinations normalize URL, scp, ports, and IPv6 forms', () => {
  assert.deepEqual(parseSshDestination('git@example.test:team/repo.git'), {
    host: 'example.test',
    port: 22,
  });
  assert.deepEqual(parseSshDestination('ssh://git@[2001:db8::1]:2222/repo'), {
    host: '2001:db8::1',
    port: 2222,
  });
  assert.equal(knownHostName('example.test', 22), 'example.test');
  assert.equal(knownHostName('2001:db8::1', 2222), '[2001:db8::1]:2222');
});

test('SSH options expose the negotiated host-key fingerprint', () => {
  const service = new HostKeyService({ file: '/known_hosts' });
  assert.deepEqual(service.sshOptions(), [
    '-o',
    'StrictHostKeyChecking=yes',
    '-o',
    'UserKnownHostsFile=/known_hosts',
    '-o',
    'LogLevel=DEBUG1',
  ]);
});

test('approval replaces only the requested destination', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-host-key-'));
  const file = path.join(directory, 'known_hosts');
  const oldKey = Buffer.from('old public key').toString('base64');
  const newKey = Buffer.from('new public key').toString('base64');
  const otherKey = Buffer.from('other public key').toString('base64');
  await fs.writeFile(file, `# retained\nexample.test ssh-ed25519 ${oldKey}\nother.test ssh-ed25519 ${otherKey}\n`);
  const service = new HostKeyService({
    file,
    exec: async () => ({ stdout: `example.test ssh-ed25519 ${newKey}\n` }),
  });
  const error = Object.assign(new Error('Host key verification failed'), {
    stderr: `debug1: Server host key: ssh-ed25519 ${fingerprint(newKey)}\nHost key verification failed.`,
  });
  const paused = service.pause(
    error,
    { host: 'example.test', port: 22 },
    {
      kind: 'repository',
      action: 'update',
      id: null,
    }
  );
  await new Promise((resolve) => service.once('required', resolve));
  const request = service.publicRequest();
  assert.equal(request.kind, 'changed');
  assert.deepEqual(request.oldFingerprints, [fingerprint(oldKey)]);
  await service.approve(request.id);
  await paused;
  const content = await fs.readFile(file, 'utf8');
  assert.match(content, /# retained/);
  assert.match(content, /other\.test ssh-ed25519/);
  assert.match(content, new RegExp(`example\\.test ssh-ed25519 ${newKey}`));
  assert.doesNotMatch(content, new RegExp(oldKey));
});

test('an identical known host key is normalized without requesting approval', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-host-key-'));
  const file = path.join(directory, 'known_hosts');
  const key = Buffer.from('known public key').toString('base64');
  await fs.writeFile(file, `example.test,alias.test ssh-ed25519 ${key}\n`);
  const service = new HostKeyService({
    file,
    exec: async () => ({ stdout: `example.test ssh-ed25519 ${key}\n` }),
  });
  let requested = false;
  service.once('required', () => {
    requested = true;
  });
  const error = Object.assign(new Error('Host key verification failed'), {
    stderr: `debug1: Server host key: ssh-ed25519 ${fingerprint(key)}\nHost key verification failed.`,
  });

  await service.pause(error, { host: 'example.test', port: 22 }, { kind: 'repository', action: 'update', id: null });

  assert.equal(requested, false);
  assert.equal(service.publicRequest(), null);
  assert.equal(await fs.readFile(file, 'utf8'), `alias.test ssh-ed25519 ${key}\nexample.test ssh-ed25519 ${key}\n`);
});

test('approval preserves other destinations on a combined host line', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-host-key-'));
  const file = path.join(directory, 'known_hosts');
  const oldKey = Buffer.from('old public key').toString('base64');
  const newKey = Buffer.from('new public key').toString('base64');
  await fs.writeFile(file, `example.test,alias.test ssh-ed25519 ${oldKey}\n`);
  const service = new HostKeyService({
    file,
    exec: async () => ({ stdout: `example.test ssh-ed25519 ${newKey}\n` }),
  });
  const error = Object.assign(new Error('Host key verification failed'), {
    stderr: `debug1: Server host key: ssh-ed25519 ${fingerprint(newKey)}\nHost key verification failed.`,
  });
  const paused = service.pause(
    error,
    { host: 'example.test', port: 22 },
    { kind: 'repository', action: 'update', id: null }
  );
  await new Promise((resolve) => service.once('required', resolve));
  await service.approve(service.publicRequest().id);
  await paused;

  const content = await fs.readFile(file, 'utf8');
  assert.match(content, new RegExp(`alias\\.test ssh-ed25519 ${oldKey}`));
  assert.match(content, new RegExp(`example\\.test ssh-ed25519 ${newKey}`));
});

test('mode preparation failure leaves the original known-hosts file intact', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-host-key-'));
  const file = path.join(directory, 'known_hosts');
  const original = '# original\n';
  const newKey = Buffer.from('new public key').toString('base64');
  await fs.writeFile(file, original);
  const filesystem = new Proxy(fs, {
    get(target, property) {
      if (property !== 'chmod') return target[property];
      return async (targetFile, mode) => {
        if (targetFile.endsWith('.tmp')) throw new Error('chmod failed');
        return target.chmod(targetFile, mode);
      };
    },
  });
  const service = new HostKeyService({
    file,
    filesystem,
    exec: async () => ({ stdout: `example.test ssh-ed25519 ${newKey}\n` }),
  });
  const error = Object.assign(new Error('Host key verification failed'), {
    stderr: `debug1: Server host key: ssh-ed25519 ${fingerprint(newKey)}\nHost key verification failed.`,
  });
  const paused = service.pause(
    error,
    { host: 'example.test', port: 22 },
    { kind: 'repository', action: 'update', id: null }
  );
  await new Promise((resolve) => service.once('required', resolve));

  await assert.rejects(service.approve(service.publicRequest().id), /chmod failed/);
  await assert.rejects(paused, /chmod failed/);
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('unrelated SSH failures never create approval requests', async () => {
  const service = new HostKeyService({ file: '/unused' });
  await assert.rejects(
    service.pause(new Error('Permission denied (publickey)'), { host: 'host', port: 22 }, {}),
    /Permission denied/
  );
  assert.equal(service.publicRequest(), null);
});
