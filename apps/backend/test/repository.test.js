import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { EventEmitter } from 'node:events';
import {
  ANYWHERE_ALLOWED_PATHS,
  APPLY_ALLOWED_PATHS,
  can_anywhere,
  can_apply,
  can_rebuild,
  disabledStatus,
  is_dirty,
  OperationCoordinator,
  parseStatus,
  REBUILD_ALLOWED_PATHS,
  RepositoryManager,
  safeGitError,
} from '../src/repository.js';

const exec = promisify(execFile);

async function git(cwd, ...args) {
  const { stdout } = await exec('git', args, { cwd });
  return stdout.trim();
}

async function fixture() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-repository-'));
  const remote = path.join(directory, 'remote.git');
  const seed = path.join(directory, 'seed');
  const checkout = path.join(directory, 'checkout');
  await git(directory, 'init', '--bare', '--initial-branch=main', remote);
  await git(directory, 'init', '--initial-branch=main', seed);
  await git(seed, 'config', 'user.name', 'test');
  await git(seed, 'config', 'user.email', 'test@example.com');
  await fs.mkdir(path.join(seed, 'inventory', 'machines'), { recursive: true });
  await fs.mkdir(path.join(seed, 'inventory', 'templates'), { recursive: true });
  await fs.writeFile(path.join(seed, 'inventory', 'machines', '.gitkeep'), '');
  await fs.writeFile(path.join(seed, 'inventory', 'templates', '.gitkeep'), '');
  await fs.writeFile(path.join(seed, 'inventory', 'pubkeys.json'), '{}\n');
  await git(seed, 'add', '.');
  await git(seed, 'commit', '-m', 'initial');
  await git(seed, 'remote', 'add', 'origin', remote);
  await git(seed, 'push', '-u', 'origin', 'main');
  const coordinator = new OperationCoordinator();
  const manager = new RepositoryManager({
    repository: remote,
    root: checkout,
    username: 'nixson-test',
    usermail: 'nixson-test@example.com',
    coordinator,
  });
  await manager.initialize();
  return { directory, remote, seed, checkout, coordinator, manager };
}

test('disabled repository status is explicit', () => {
  assert.deepEqual(disabledStatus(), {
    enabled: false,
    automaticFlakeUpdates: false,
    operation: 'idle',
    state: 'disabled',
    branch: null,
    localCommit: null,
    remoteCommit: null,
    inventoryChanges: false,
    deploymentOnlyChanges: false,
    lastSuccessfulUpdate: null,
    error: null,
  });
});

test('git errors retain the context from multiline messages', () => {
  assert.equal(
    safeGitError({ stderr: 'Please verify your access rights\nand the repository exists.\n' }),
    'Please verify your access rights and the repository exists.'
  );
});

test('automatic flake updates default to enabled and persist in the inventory', async (t) => {
  const context = await fixture();
  t.after(() => fs.rm(context.directory, { recursive: true, force: true }));
  assert.equal(await context.manager.automaticFlakeUpdatesEnabled(), true);

  const setting = path.join(context.checkout, 'inventory', 'auto-update.json');
  await fs.writeFile(setting, '{"enabled":false}\n');
  assert.equal((await context.manager.status()).automaticFlakeUpdates, false);
  await context.manager.apply('disable automatic flake updates');
  assert.equal(await git(context.remote, 'show', 'main:inventory/auto-update.json'), '{"enabled":false}');

  const restarted = new RepositoryManager({
    repository: context.remote,
    root: context.checkout,
    coordinator: new OperationCoordinator(),
  });
  assert.equal(await restarted.automaticFlakeUpdatesEnabled(), false);
  await fs.writeFile(setting, '{"enabled":true}\n');
  assert.equal(await restarted.automaticFlakeUpdatesEnabled(), true);
  await fs.writeFile(setting, '{"enabled":"false"}\n');
  await assert.rejects(restarted.automaticFlakeUpdatesEnabled(), /Invalid automatic flake update setting/);
});

test('operation allowlists are separately defined', () => {
  assert.notEqual(APPLY_ALLOWED_PATHS, ANYWHERE_ALLOWED_PATHS);
  assert.notEqual(ANYWHERE_ALLOWED_PATHS, REBUILD_ALLOWED_PATHS);
  assert.deepEqual(APPLY_ALLOWED_PATHS, ['inventory/', 'flake.lock', 'hosts/hardware/']);
  for (const allowedPaths of [ANYWHERE_ALLOWED_PATHS, REBUILD_ALLOWED_PATHS]) {
    assert.deepEqual(allowedPaths, ['inventory/deployment.json', 'flake.lock', 'hosts/hardware/']);
  }
});

test('dirty status and operation eligibility use every porcelain entry path', () => {
  assert.equal(is_dirty(parseStatus('')), false);
  for (const code of [' M', 'M ', '??', ' D', 'D ', 'UU']) {
    assert.equal(is_dirty(parseStatus(`${code} inventory/deployment.json\0`)), true);
  }

  const allowed = parseStatus(
    ' M inventory/deployment.json\0?? flake.lock\0R  hosts/hardware/new.nix\0hosts/hardware/old.nix\0'
  );
  for (const canOperate of [can_apply]) {
    assert.equal(canOperate([]), true);
    assert.equal(canOperate(allowed), true);
    for (const file of [
      'inventory-backup/web.json',
      'somewhere/flake.lock',
      'hosts/hardware-backup/web.nix',
      'hosts/web.nix',
    ]) {
      assert.equal(canOperate(parseStatus(` M ${file}\0`)), false);
    }
    for (const file of [
      'inventory/deployment.json.bak',
      'inventory/machines/web.json',
      'inventory/templates/base.json',
      'inventory/pubkeys.json',
    ]) {
      assert.equal(canOperate(parseStatus(` M ${file}\0`)), canOperate === can_apply);
    }
    assert.equal(canOperate(parseStatus('C  hosts/hardware/copy.nix\0outside.nix\0')), false);
  }
});

test('Anywhere and rebuild accept unapplied changes in any path', () => {
  for (const canOperate of [can_anywhere, can_rebuild]) {
    assert.equal(canOperate([]), true);
    for (const code of [' M', 'M ', '??', ' D', 'D ', 'UU']) {
      assert.equal(canOperate(parseStatus(`${code} inventory/machines/web.json\0`)), true);
      assert.equal(canOperate(parseStatus(`${code} outside.nix\0`)), true);
    }
    assert.equal(canOperate(parseStatus('R  hosts/hardware/new.nix\0outside.nix\0')), true);
    assert.equal(canOperate(parseStatus('C  hosts/hardware/copy.nix\0outside.nix\0')), true);
  }
});

test('apply, clean update, scoped reset, and checkout reuse', async (t) => {
  const context = await fixture();
  t.after(() => fs.rm(context.directory, { recursive: true, force: true }));
  const machine = path.join(context.checkout, 'inventory', 'machines', 'web.json');
  await fs.writeFile(machine, '{"hostname":"web"}\n');

  const status = await context.manager.status();
  assert.equal(status.state, 'dirty');
  assert.equal(status.inventoryChanges, true);

  const applied = await context.manager.apply('add web machine');
  assert.equal(applied.state, 'clean');
  assert.match(applied.pushedCommit, /^[a-f0-9]{40}$/);
  assert.equal(await git(context.remote, 'show', 'main:inventory/machines/web.json'), '{"hostname":"web"}');

  await fs.writeFile(path.join(context.checkout, 'README.local'), 'do not commit\n');
  await fs.writeFile(machine, '{"hostname":"changed"}\n');
  await assert.rejects(context.manager.apply('must reject'), /Apply allowlist/);
  await fs.unlink(path.join(context.checkout, 'README.local'));

  await fs.writeFile(path.join(context.checkout, 'inventory', 'machines', 'untracked.json'), '{}\n');
  await fs.writeFile(path.join(context.checkout, 'outside.txt'), 'keep\n');
  const reset = await context.manager.reset();
  assert.equal(reset.state, 'dirty');
  await assert.rejects(fs.access(path.join(context.checkout, 'inventory', 'machines', 'untracked.json')));
  await fs.access(path.join(context.checkout, 'outside.txt'));

  await fs.unlink(path.join(context.checkout, 'outside.txt'));
  await git(context.seed, 'pull', '--ff-only', 'origin', 'main');
  await fs.writeFile(path.join(context.seed, 'inventory', 'pubkeys.json'), '{"new":"key"}\n');
  await git(context.seed, 'add', 'inventory');
  await git(context.seed, 'commit', '-m', 'remote change');
  await git(context.seed, 'push', 'origin', 'main');
  const updated = await context.manager.update();
  assert.equal(updated.state, 'clean');
  assert.equal(await fs.readFile(path.join(context.checkout, 'inventory', 'pubkeys.json'), 'utf8'), '{"new":"key"}\n');

  const reused = new RepositoryManager({
    repository: context.remote,
    root: context.checkout,
    coordinator: new OperationCoordinator(),
  });
  await reused.initialize();
  assert.equal((await reused.status()).branch, 'main');
});

test('repository and inventory operations reject conflicts', async () => {
  const coordinator = new OperationCoordinator();
  let release;
  const active = coordinator.withRepository(
    'updating',
    () =>
      new Promise((resolve) => {
        release = resolve;
      })
  );
  await assert.rejects(
    coordinator.withInventoryWrite(() => undefined),
    (error) => error.status === 409
  );
  release();
  await active;
});

test('an update-triggered initialization keeps the initiating action identity', async () => {
  const manager = new RepositoryManager({
    repository: '/unused',
    root: '/unused',
    coordinator: new OperationCoordinator(),
  });
  let initializationAction;
  manager.initialize = async (action) => {
    initializationAction = action;
    manager.lifecycle = 'ready';
  };
  manager.run = async (_operation, callback) => callback();
  manager.git = async (args) => {
    if (args[0] === 'status') return '';
    if (args[0] === 'rev-list') return '0\t0';
    throw new Error(`Unexpected git command: ${args.join(' ')}`);
  };
  manager.networkGit = async () => {};

  await manager.update();

  assert.equal(initializationAction, 'update');
});

for (const decision of ['approved', 'declined', 'expired', 'failed']) {
  test(`repository lifecycle recovers after a normal action is ${decision}`, async () => {
    const hostKeys = new EventEmitter();
    const manager = new RepositoryManager({
      repository: '/unused',
      root: '/unused',
      coordinator: new OperationCoordinator(),
      hostKeys,
    });
    manager.lifecycle = 'ready';
    const request = {
      operation: { kind: 'repository', action: 'update', id: null },
    };

    const operation = manager.run('updating', async () => {
      hostKeys.emit('required', request);
      assert.equal(manager.lifecycle, 'waiting-for-host-key');
      hostKeys.emit('resolved', request, decision);
      if (decision !== 'approved') throw new Error('Host-key operation failed');
      return {};
    });

    if (decision === 'approved') {
      await operation;
      assert.equal(manager.lifecycle, 'ready');
    } else {
      await assert.rejects(operation, /Host-key operation failed/);
      assert.equal(manager.lifecycle, 'ready');
      assert.equal(manager.coordinator.operation, 'idle');
    }
  });
}

test('a failed push is retried without creating a duplicate commit', async (t) => {
  const context = await fixture();
  t.after(() => fs.rm(context.directory, { recursive: true, force: true }));
  const hook = path.join(context.remote, 'hooks', 'pre-receive');
  await fs.writeFile(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  await fs.writeFile(path.join(context.checkout, 'flake.lock'), '{}\n');

  await assert.rejects(context.manager.apply('retry me'));
  const commit = await git(context.checkout, 'rev-parse', 'HEAD');
  assert.equal((await context.manager.status()).state, 'ahead');

  await fs.unlink(hook);
  const retried = await context.manager.apply('not used');
  assert.equal(retried.pushedCommit, commit);
  assert.equal(await git(context.checkout, 'rev-list', '--count', 'HEAD'), '2');
});

test('a rejected commit preserves inventory and releases the operation for retry', async (t) => {
  const context = await fixture();
  t.after(() => fs.rm(context.directory, { recursive: true, force: true }));
  const hook = path.join(context.checkout, '.git', 'hooks', 'pre-commit');
  await fs.writeFile(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const machine = path.join(context.checkout, 'inventory', 'machines', 'web.json');
  await fs.writeFile(machine, '{"hostname":"web"}\n');
  const before = await git(context.remote, 'rev-parse', 'main');

  await assert.rejects(context.manager.apply('rejected commit'));
  assert.equal(await git(context.remote, 'rev-parse', 'main'), before);
  assert.equal(context.coordinator.operation, 'idle');
  assert.equal((await context.manager.status()).state, 'dirty');
  assert.equal(await fs.readFile(machine, 'utf8'), '{"hostname":"web"}\n');

  await fs.unlink(hook);
  assert.equal((await context.manager.apply('retry commit')).state, 'clean');
  assert.equal(await git(context.remote, 'show', 'main:inventory/machines/web.json'), '{"hostname":"web"}');
});

test('apply rejects a staged rename from outside inventory', async (t) => {
  const context = await fixture();
  t.after(() => fs.rm(context.directory, { recursive: true, force: true }));
  const outside = path.join(context.checkout, 'outside.txt');
  const moved = path.join(context.checkout, 'inventory', 'moved.txt');
  await fs.writeFile(outside, 'outside inventory\n');
  await git(context.checkout, 'add', 'outside.txt');
  await git(context.checkout, 'commit', '-m', 'add outside file');
  await git(context.checkout, 'push', 'origin', 'main');
  await git(context.checkout, 'mv', 'outside.txt', 'inventory/moved.txt');
  const beforeApply = await git(context.checkout, 'rev-parse', 'HEAD');

  await assert.rejects(context.manager.apply('must reject rename'), /Apply allowlist/);

  assert.equal(await git(context.checkout, 'rev-parse', 'HEAD'), beforeApply);
  assert.match(await git(context.checkout, 'status', '--short'), /^R  outside\.txt -> inventory\/moved\.txt$/);
  await fs.access(moved);
});

test('deployment configuration can be applied by itself and with other inventory changes', async (t) => {
  const context = await fixture();
  t.after(() => fs.rm(context.directory, { recursive: true, force: true }));
  const deployment = path.join(context.checkout, 'inventory', 'deployment.json');
  await fs.writeFile(deployment, '[]\n');

  const status = await context.manager.status();
  assert.equal(status.state, 'dirty');
  assert.equal(status.inventoryChanges, true);
  assert.equal(status.deploymentOnlyChanges, true);
  await assert.rejects(context.manager.update(), /local changes/);
  const applied = await context.manager.apply('deployment only');
  assert.equal(applied.state, 'clean');
  assert.equal(await git(context.remote, 'show', 'main:inventory/deployment.json'), '[]');

  const machine = path.join(context.checkout, 'hosts', 'hardware', 'web.nix');
  await fs.mkdir(path.dirname(machine), { recursive: true });
  await fs.writeFile(deployment, '[{}]\n');
  await fs.writeFile(machine, '{}\n');
  const combined = await context.manager.apply('update deployment and add hardware');

  assert.equal(combined.state, 'clean');
  assert.equal(await git(context.remote, 'show', 'main:inventory/deployment.json'), '[{}]');
  assert.equal(await git(context.remote, 'show', 'main:hosts/hardware/web.nix'), '{}');
});

test('tracked deployment configuration changes are reported as deployment-only dirty', async (t) => {
  const context = await fixture();
  t.after(() => fs.rm(context.directory, { recursive: true, force: true }));
  const deployment = path.join(context.checkout, 'inventory', 'deployment.json');
  await fs.writeFile(deployment, '[]\n');
  await git(context.checkout, 'add', 'inventory/deployment.json');

  let status = await context.manager.status();
  assert.equal(status.state, 'dirty');
  assert.equal(status.inventoryChanges, true);
  assert.equal(status.deploymentOnlyChanges, true);

  await context.manager.apply('add deployment configuration');
  await fs.writeFile(deployment, '[{}]\n');
  status = await context.manager.status();
  assert.equal(status.state, 'dirty');
  assert.equal(status.inventoryChanges, true);
  assert.equal(status.deploymentOnlyChanges, true);

  await git(context.checkout, 'add', 'inventory/deployment.json');
  status = await context.manager.status();
  assert.equal(status.state, 'dirty');
  assert.equal(status.inventoryChanges, true);
  assert.equal(status.deploymentOnlyChanges, true);

  await context.manager.apply('modify deployment configuration');
  await fs.unlink(deployment);
  status = await context.manager.status();
  assert.equal(status.state, 'dirty');
  assert.equal(status.inventoryChanges, true);
  assert.equal(status.deploymentOnlyChanges, true);

  const deleted = await context.manager.apply('delete deployment configuration');
  assert.equal(deleted.state, 'clean');
  await assert.rejects(git(context.remote, 'show', 'main:inventory/deployment.json'));

  await fs.writeFile(deployment, '[]\n');
  await context.manager.apply('restore deployment configuration');
  await git(context.checkout, 'mv', 'inventory/deployment.json', 'inventory/deployment-old.json');
  status = await context.manager.status();
  assert.equal(status.state, 'dirty');
  assert.equal(status.inventoryChanges, true);
  assert.equal(status.deploymentOnlyChanges, false);
  const entries = parseStatus(await git(context.checkout, 'status', '--porcelain=v1', '-z'));
  assert.equal(can_apply(entries), true);
  await git(context.checkout, 'mv', 'inventory/deployment-old.json', 'inventory/deployment.json');

  await fs.writeFile(path.join(context.checkout, 'unrelated.txt'), 'other\n');
  status = await context.manager.status();
  assert.equal(status.state, 'dirty');
  assert.equal(status.deploymentOnlyChanges, false);
});

for (const decision of ['declined', 'expired', 'failed']) {
  test(`dirty checkout can reset and update after host-key approval is ${decision}`, async (t) => {
    const context = await fixture();
    t.after(() => fs.rm(context.directory, { recursive: true, force: true }));
    const hostKeys = new EventEmitter();
    const manager = new RepositoryManager({
      repository: context.remote,
      root: context.checkout,
      coordinator: context.coordinator,
      hostKeys,
    });
    await manager.initialize();
    await fs.writeFile(path.join(context.checkout, 'inventory', 'deployment.json'), '[]\n');
    await assert.rejects(manager.update(), /local changes/);
    await assert.rejects(
      manager.run('applying', async () => {
        const request = { operation: { kind: 'repository', action: 'apply', id: null } };
        hostKeys.emit('required', request);
        hostKeys.emit('resolved', request, decision);
        throw new Error('Host-key operation failed');
      }),
      /Host-key operation failed/
    );
    const status = await manager.status();
    assert.equal(status.state, 'dirty');
    assert.equal(status.inventoryChanges, true);
    assert.equal(status.operation, 'idle');
    assert.equal((await manager.reset()).state, 'clean');
    assert.equal((await manager.update()).state, 'clean');
  });
}

async function finishInstallerJob(manager) {
  while (manager.installerJob.state === 'running') {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return manager.installerJob;
}

test('upgrade updates only flake.lock, commits and pushes; dirty checkout is preserved', async (t) => {
  const context = await fixture();
  t.after(() => fs.rm(context.directory, { recursive: true, force: true }));
  const { manager, checkout, remote } = context;
  let calls = 0;
  manager.nix = async (args) => {
    assert.deepEqual(args, ['flake', 'update']);
    calls += 1;
    await fs.writeFile(path.join(checkout, 'flake.lock'), '{"updated":true}\n');
  };
  manager.startInstallerAction('upgrade');
  assert.equal((await finishInstallerJob(manager)).state, 'succeeded');
  assert.equal(await git(remote, 'show', 'main:flake.lock'), '{"updated":true}');
  assert.equal((await manager.status()).state, 'clean');
  await fs.writeFile(path.join(checkout, 'inventory', 'pubkeys.json'), '{"local":true}\n');
  manager.startInstallerAction('upgrade');
  assert.equal((await finishInstallerJob(manager)).state, 'failed');
  assert.equal(calls, 1);
  assert.equal(await fs.readFile(path.join(checkout, 'inventory', 'pubkeys.json'), 'utf8'), '{"local":true}\n');
});

test('ISO build uses installer target, keeps output outside checkout and serializes operations', async (t) => {
  const context = await fixture();
  t.after(() => fs.rm(context.directory, { recursive: true, force: true }));
  const { manager, coordinator, checkout } = context;
  t.after(() => manager.installerImage && fs.rm(manager.installerImage.directory, { recursive: true, force: true }));
  let release;
  manager.nix = async (args) => {
    assert.deepEqual(args.slice(0, 3), [
      'build',
      '.#nixosConfigurations.installer.config.system.build.isoImage',
      '--out-link',
    ]);
    assert.equal(args[3].startsWith(checkout), false);
    await fs.mkdir(path.join(args[3], 'iso'), { recursive: true });
    await fs.writeFile(path.join(args[3], 'iso', 'test.iso'), 'ISO contents');
    await new Promise((resolve) => {
      release = resolve;
    });
  };
  manager.startInstallerAction('iso');
  while (!release) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.throws(() => manager.startInstallerAction('upgrade'), /in progress/);
  await assert.rejects(
    coordinator.withInventoryWrite(() => {}),
    /in progress/
  );
  release();
  assert.equal((await finishInstallerJob(manager)).state, 'succeeded');
  assert.equal(await fs.readFile(manager.installerImage.file, 'utf8'), 'ISO contents');
  assert.equal((await manager.status()).state, 'clean');
  manager.nix = async () => {
    throw new Error('Installer configuration missing');
  };
  manager.startInstallerAction('iso');
  assert.equal((await finishInstallerJob(manager)).state, 'failed');
  assert.match(manager.installerJob.error, /Installer configuration missing/);
  assert.equal(coordinator.operation, 'idle');
});

test('installer console captures live stdout and stderr and bounds retained output', async () => {
  const manager = new RepositoryManager({
    repository: '/private/repository',
    root: process.cwd(),
    key: '/private/key',
    coordinator: new OperationCoordinator(),
  });
  manager.installerJob = { state: 'running', output: '' };
  const execution = manager.installerCommand(
    process.execPath,
    [
      '-e',
      "process.stdout.write('live stdout\\n'); process.stderr.write('live stderr\\n'); setTimeout(() => {}, 200);",
    ],
    { cwd: process.cwd() }
  );
  await new Promise((resolve) => execution.child.stdout.once('data', resolve));
  assert.match(manager.installerJob.output, /live stdout/);
  assert.equal(execution.child.exitCode, null);
  await execution;
  assert.match(manager.installerJob.output, /live stderr/);
  manager.appendInstallerOutput('x'.repeat(200000));
  assert.equal(manager.installerJob.output.length, 128 * 1024);
  manager.appendInstallerOutput('/private/repository /private/key');
  assert.match(manager.installerJob.output, /\[repository\] \[repository key\]$/);
});
