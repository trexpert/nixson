import assert from 'node:assert/strict';
import test from 'node:test';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decryptVault,
  encryptVault,
  readVault,
  writeVault,
  generatePassword,
  deploymentVaultCredentials,
} from '../src/vault.js';

const secrets = { machine: { sshKey: 'private-key', wheelPassword: 'secret-password' } };
test('vault round trips without exposing machine names or credentials and randomizes writes', async () => {
  const first = await encryptVault(secrets, 'vault password');
  const second = await encryptVault(secrets, 'vault password');
  assert.notDeepEqual(first, second);
  assert.deepEqual(await decryptVault(first, 'vault password'), secrets);
  for (const text of ['machine', 'private-key', 'secret-password']) assert.ok(!JSON.stringify(first).includes(text));
  await assert.rejects(decryptVault(first, 'wrong password'), /Could not unlock/);
  const tag = Buffer.from(first.tag, 'base64');
  tag[0] ^= 1;
  await assert.rejects(decryptVault({ ...first, tag: tag.toString('base64') }, 'vault password'), /Could not unlock/);
  await assert.rejects(decryptVault({ ...first, version: 2 }, 'vault password'), /Unsupported/);
});
test('atomic encrypted storage, preservation and failed writes', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-test-'));
  const file = path.join(directory, 'vault.json');
  try {
    await writeVault(file, secrets, 'password');
    assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
    const value = await readVault(file, 'password');
    value.second = { wheelPassword: generatePassword() };
    await writeVault(file, value, 'password');
    assert.deepEqual((await readVault(file, 'password')).machine, secrets.machine);
    const original = await fs.readFile(file, 'utf8');
    await assert.rejects(writeVault(file, { machine: { wheelPassword: 'bad\ninput' } }, 'password'));
    assert.equal(await fs.readFile(file, 'utf8'), original);
    assert.deepEqual(await fs.readdir(directory), ['vault.json']);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('password generation and credential validation reject unsafe inputs', async () => {
  const passwords = new Set(Array.from({ length: 100 }, generatePassword));
  assert.equal(passwords.size, 100);
  for (const password of passwords) assert.match(password, /^[A-Za-z0-9_-]{32}$/);
  await assert.rejects(encryptVault(secrets, ''), /vault password/);
  await assert.rejects(encryptVault({ machine: { unexpected: 'secret' } }, 'password'), /credential/);
  await assert.rejects(encryptVault({ '../machine': {} }, 'password'), /machine/);
});

test('manual CLI opens and edits the same encrypted format without password argv', async () => {
  const { spawn } = await import('node:child_process');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-cli-test-'));
  const file = path.join(directory, 'vault.json');
  const editor = path.join(directory, 'editor');
  const script = fileURLToPath(new URL('../src/scripts/vault.js', import.meta.url));
  const run = (action, password) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [script, action, file], {
        cwd: directory,
        env: { PATH: process.env.PATH, EDITOR: editor, TMPDIR: directory },
        stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
      child.stdio[3].end(password);
    });
  try {
    await writeVault(file, secrets, 'password');
    const opened = await run('open', 'password');
    assert.equal(opened.code, 0);
    assert.deepEqual(JSON.parse(opened.stdout), secrets);
    await fs.writeFile(
      editor,
      '#!/usr/bin/env node\nrequire("node:fs").writeFileSync(process.argv[2], JSON.stringify({ edited: { wheelPassword: "changed" } }));\n',
      { mode: 0o700 }
    );
    assert.equal((await run('edit', 'password')).code, 0);
    assert.deepEqual(await readVault(file, 'password'), { edited: { wheelPassword: 'changed' } });
    await fs.writeFile(
      editor,
      '#!/usr/bin/env node\nconst fs = require("node:fs");\n' +
        'if ((fs.statSync(process.argv[2]).mode & 0o777) !== 0o600) process.exit(3);\n' +
        `fs.writeFileSync(process.argv[2], '{"private-key-secret": invalid}');\n`,
      { mode: 0o700 }
    );
    const invalid = await run('edit', 'password');
    assert.equal(invalid.code, 1);
    assert.match(invalid.stderr, /Invalid edited vault JSON/);
    assert.doesNotMatch(invalid.stderr, /private-key-secret/);
    assert.deepEqual(await readVault(file, 'password'), { edited: { wheelPassword: 'changed' } });
    assert.deepEqual((await fs.readdir(directory)).sort(), ['editor', 'vault.json']);
    const before = await fs.readFile(file, 'utf8');
    assert.equal((await run('edit', 'wrong')).code, 1);
    assert.equal(await fs.readFile(file, 'utf8'), before);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('shared vault selects scoped user passwords and never returns private keys', async () => {
  const value = {
    $repository: { sshKeyPassword: 'key-passphrase' },
    '$machine/web/admin': { wheelPassword: 'web-admin' },
    '$machine/web/operator': { wheelPassword: 'web-operator' },
    '$template/base/admin': { wheelPassword: 'base-admin' },
    web: { sshKey: 'legacy-private-key', wheelPassword: 'legacy-password' },
  };
  const vault = await decryptVault(await encryptVault(value, 'shared-password'), 'shared-password');
  assert.deepEqual(deploymentVaultCredentials(vault, 'web', 'base', 'admin'), {
    sshKeyPassword: 'key-passphrase',
    wheelPassword: 'web-admin',
  });
  assert.equal(deploymentVaultCredentials(vault, 'web', 'base', 'operator').wheelPassword, 'web-operator');
  assert.equal(deploymentVaultCredentials(vault, 'other', 'base', 'admin').wheelPassword, 'base-admin');
  assert.equal(deploymentVaultCredentials(vault, 'web', 'base', 'unknown').wheelPassword, 'legacy-password');
  assert.equal(deploymentVaultCredentials(vault, 'other', 'base', 'unknown').wheelPassword, undefined);
  assert.equal(deploymentVaultCredentials(vault, 'web', 'base', 'admin').sshKey, undefined);
  await assert.rejects(encryptVault({ $repository: { sshKeyPassword: 'bad\ninput' } }, 'password'));
});

test('changing the vault password preserves credentials and rejects the old password', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-password-test-'));
  const file = path.join(directory, 'vault.json');
  const credentials = { ...secrets, $repository: { sshKeyPassword: 'key-passphrase' } };
  try {
    await writeVault(file, credentials, 'old-password');
    const vault = await readVault(file, 'old-password');
    await writeVault(file, vault, 'new-password');
    assert.deepEqual(await readVault(file, 'new-password'), credentials);
    await assert.rejects(readVault(file, 'old-password'), /Could not unlock/);
    const encrypted = await fs.readFile(file, 'utf8');
    await assert.rejects(writeVault(file, vault, ''), /vault password/);
    assert.equal(await fs.readFile(file, 'utf8'), encrypted);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
