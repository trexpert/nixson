import assert from 'node:assert/strict';
import test from 'node:test';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  DeploymentManager,
  readNixpkgsRevision,
  deploymentRepositoryReady,
  deploymentCommand,
  normalizeDeployment,
  parseTarget,
  validateDeployment,
} from '../src/deployment.js';

function fakePty() {
  let onData;
  let onExit;
  return {
    writes: [],
    onData(listener) {
      onData = listener;
    },
    onExit(listener) {
      onExit = listener;
    },
    emitData(data) {
      onData(data);
    },
    emitExit(exitCode, signal = 0) {
      onExit({ exitCode, signal });
    },
    write(data) {
      this.writes.push(data);
    },
  };
}

test('host-key approval clears stale password requests before publishing the paused operation', () => {
  const hostKeys = new EventEmitter();
  const manager = new DeploymentManager({ hostKeys });
  manager.operation = {
    id: 'deployment-1',
    state: 'running',
    secretRequired: true,
    secretKind: 'sudo',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
  };
  const request = { operation: { kind: 'deployment', id: 'deployment-1' } };

  hostKeys.emit('required', request);

  const paused = manager.publicOperation();
  assert.equal(paused.state, 'waiting-for-host-key');
  assert.equal(paused.secretRequired, false);
  assert.equal(paused.secretKind, null);
  assert.deepEqual(manager.operation.events.at(-1).data, paused);

  hostKeys.emit('resolved', request, 'approved');
  assert.equal(manager.publicOperation().state, 'running');
  assert.equal(manager.publicOperation().secretRequired, false);
  assert.equal(manager.operation.events.at(-1).type, 'status');
  assert.equal(manager.operation.events.at(-1).data.state, 'running');
});

test('password submission publishes the cleared prompt before the child can request another secret', () => {
  const manager = new DeploymentManager({});
  manager.operation = {
    id: 'deployment-1',
    state: 'running',
    secretRequired: true,
    secretKind: 'sudo',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
  };
  const events = [];
  manager.subscribe('deployment-1', 0, (event) => events.push(event));
  manager.child = {
    write(value) {
      assert.equal(value, 'secret\n');
      assert.equal(events.at(-1).type, 'status');
      assert.equal(events.at(-1).data.secretRequired, false);
      assert.equal(events.at(-1).data.secretKind, null);
      manager.operation.secretRequired = true;
      manager.operation.secretKind = 'ssh-key';
      manager.emit('password-required', { kind: 'ssh-key' });
    },
  };

  manager.submitSecret('deployment-1', 'secret');

  assert.equal(events.at(-1).type, 'password-required');
  assert.equal(manager.publicOperation().secretRequired, true);
  assert.equal(manager.publicOperation().secretKind, 'ssh-key');
});

test('legacy deployment options default off', () => {
  assert.deepEqual(normalizeDeployment({ machine: 'web', target: 'root@host:22' }), {
    machine: 'web',
    target: 'root@host:22',
    sudo: false,
    askSudoPassword: false,
  });
});

test('deployment option validation enforces sudo dependency', () => {
  assert.equal(
    validateDeployment({
      machine: 'web',
      target: 'root@host:22',
      sudo: false,
      askSudoPassword: true,
    }),
    'askSudoPassword requires sudo'
  );
});

test('target parsing keeps the remote host and port separate', () => {
  assert.deepEqual(parseTarget('root@example.test:2222'), {
    host: 'root@example.test',
    port: '2222',
  });
});

test('rebuild command uses argv and child environment', () => {
  const command = deploymentCommand(
    'rebuild',
    {
      machine: 'web',
      target: 'root@example.test:2222',
      sudo: true,
      askSudoPassword: true,
    },
    { PATH: '/bin' },
    [],
    '/run/keys/deployment'
  );
  assert.equal(command.command, 'nixos-rebuild');
  assert.deepEqual(command.args, [
    'switch',
    '--flake',
    'path:.#web',
    '--target-host',
    'root@example.test',
    '--sudo',
    '--ask-sudo-password',
  ]);
  assert.equal(command.env.NIX_SSHOPTS, "-p 2222 -i '/run/keys/deployment' -o IdentitiesOnly=yes");
});

test('anywhere passes the deployment key as native SSH options', () => {
  const command = deploymentCommand(
    'anywhere',
    { machine: 'web', target: 'root@example.test:2222' },
    {
      PATH: '/bin',
      GIT_SSH_COMMAND: 'ssh -i /run/keys/repository',
      NIX_SSHOPTS: '-i /stale/key',
    },
    ['-o', 'UserKnownHostsFile=/known_hosts', '-o', 'StrictHostKeyChecking=yes'],
    '/run/keys/deployment'
  );

  assert.deepEqual(command.args, [
    '-i',
    '/run/keys/deployment',
    '--ssh-option',
    'IdentitiesOnly=yes',
    '--flake',
    'path:.#web',
    '--generate-hardware-config',
    'nixos-generate-config',
    './hosts/hardware/web.nix',
    '--ssh-port',
    '2222',
    '--ssh-option',
    'UserKnownHostsFile=/known_hosts',
    '--ssh-option',
    'StrictHostKeyChecking=yes',
    'root@example.test',
  ]);
  assert.equal(command.env.NIX_SSHOPTS, undefined);
  assert.equal(command.env.GIT_SSH_COMMAND, 'ssh -i /run/keys/repository');
});

test('anywhere does not add a remote terminal option for sudo passwords', () => {
  const command = deploymentCommand(
    'anywhere',
    {
      machine: 'web',
      target: 'admin@example.test:2222',
      sudo: true,
      askSudoPassword: true,
    },
    { PATH: '/bin' }
  );

  assert.equal(command.args.includes('RequestTTY=force'), false);
  assert.equal(command.args.at(-1), 'admin@example.test');
});

test('deployment commands spawn in a 120 by 30 PTY', async () => {
  const child = fakePty();
  let spawnArgs;
  const manager = new DeploymentManager({
    root: '/repo',
    spawnProcess: (...args) => {
      spawnArgs = args;
      return child;
    },
  });
  const operation = {
    id: 'deployment-1',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
    secretRequired: false,
  };
  const execution = manager.execute(
    { command: 'deployment-command', args: ['arg'], env: { PATH: '/bin' } },
    operation,
    { host: 'example.test', port: 22 },
    { kind: 'deployment', action: 'rebuild', id: operation.id }
  );

  assert.deepEqual(spawnArgs, [
    'deployment-command',
    ['arg'],
    { cwd: '/repo', env: { PATH: '/bin' }, cols: 120, rows: 30 },
  ]);
  child.emitExit(0);
  assert.equal(await execution, 0);
});

test('deployment logs strip terminal controls and preserve line breaks', async () => {
  const child = fakePty();
  const manager = new DeploymentManager({ root: '/unused', spawnProcess: () => child });
  const operation = {
    id: 'deployment-1',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
    secretRequired: false,
  };
  const execution = manager.execute(
    { command: 'deployment-command', args: [], env: {} },
    operation,
    { host: 'example.test', port: 22 },
    { kind: 'deployment', action: 'rebuild', id: operation.id }
  );

  child.emitData('\x1b[32mfirst\x1b[0m\r\nsecond\rthird\x1b');
  child.emitExit(0);

  assert.equal(operation.events[0].data.text, 'first\nsecond\nthird');
  assert.equal(await execution, 0);
});

test('subscribers remain scoped to their operation ID', () => {
  const manager = new DeploymentManager({});
  const oldEvents = [];
  const old = {
    id: 'old',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
  };
  manager.operation = old;
  const unsubscribe = manager.subscribe('old', 0, (event) => oldEvents.push(event));
  oldEvents.length = 0;
  manager.operation = {
    id: 'new',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
  };
  manager.emit('log', { stream: 'stdout', text: 'new output' });
  assert.deepEqual(oldEvents, []);
  unsubscribe();
});

test('anywhere stops and reports remote permission denial', async () => {
  const child = fakePty();
  child.kill = (signal) => {
    assert.equal(signal, 'SIGTERM');
    queueMicrotask(() => child.emitExit(1, 15));
  };
  const manager = new DeploymentManager({
    root: '/unused',
    spawnProcess: () => child,
  });
  const operation = {
    id: 'deployment-1',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
    secretRequired: false,
  };

  const execution = manager.execute(
    { command: 'nixos-anywhere', args: [], env: {} },
    operation,
    { host: 'example.test', port: 22 },
    { kind: 'deployment', action: 'anywhere', id: operation.id }
  );
  child.emitData('root@example.test: Permission denied (publickey).\n');

  await assert.rejects(execution, (error) => {
    assert.equal(error.code, 'REMOTE_PERMISSION_DENIED');
    assert.match(error.message, /Permission denied/);
    return true;
  });
});

test('password prompts identify whether LUKS or sudo credentials are required', async () => {
  for (const [action, prompt, expectedKind] of [
    ['anywhere', 'Password: ', 'luks'],
    ['anywhere', '[sudo] password for admin: ', 'sudo'],
    ['rebuild', 'Password: ', 'sudo'],
  ]) {
    const child = fakePty();
    const manager = new DeploymentManager({
      root: '/unused',
      spawnProcess: () => child,
    });
    const operation = {
      id: `deployment-${action}`,
      events: [],
      listeners: new Set(),
      nextEventId: 1,
      secretRequired: false,
      secretKind: null,
    };

    const execution = manager.execute(
      { command: 'deployment-command', args: [], env: {} },
      operation,
      { host: 'example.test', port: 22 },
      { kind: 'deployment', action, id: operation.id }
    );
    child.emitData(prompt.slice(0, -2));
    child.emitData(prompt.slice(-2));

    assert.equal(operation.secretKind, expectedKind);
    assert.deepEqual(operation.events.at(-1), {
      id: operation.events.length,
      type: 'password-required',
      data: { kind: expectedKind },
    });
    assert.equal(operation.events[0].data.stream, 'stdout');
    child.emitExit(0);
    await execution;
  }
});

test('SSH key passphrase prompts request the deployment key passphrase', async () => {
  const child = fakePty();
  const manager = new DeploymentManager({ root: '/unused', spawnProcess: () => child });
  const operation = {
    id: 'deployment-ssh-key',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
    secretRequired: false,
    secretKind: null,
  };

  const execution = manager.execute(
    { command: 'deployment-command', args: [], env: {} },
    operation,
    { host: 'example.test', port: 22 },
    { kind: 'deployment', action: 'rebuild', id: operation.id }
  );
  child.emitData("Enter passphrase for key '/run/keys/deployment': ");

  assert.equal(operation.secretKind, 'ssh-key');
  assert.deepEqual(operation.events.at(-1).data, { kind: 'ssh-key' });
  manager.operation = { ...operation, state: 'running' };
  manager.child = child;
  manager.submitSecret(operation.id, 'secret');
  assert.deepEqual(child.writes, ['secret\n']);
  assert.equal(manager.operation.secretRequired, false);
  assert.equal(manager.operation.secretKind, null);
  child.emitExit(0);
  await execution;
});

test('PTY exit and synchronous startup errors are reported', async () => {
  const child = fakePty();
  const operation = {
    id: 'deployment-1',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
    secretRequired: false,
  };
  const identity = { kind: 'deployment', action: 'rebuild', id: operation.id };
  const manager = new DeploymentManager({ root: '/unused', spawnProcess: () => child });
  const execution = manager.execute(
    { command: 'deployment-command', args: [], env: {} },
    operation,
    { host: 'example.test', port: 22 },
    identity
  );
  child.emitExit(23);
  assert.equal(await execution, 23);

  const startupError = new Error('PTY startup failed');
  manager.spawnProcess = () => {
    throw startupError;
  };
  await assert.rejects(
    manager.execute(
      { command: 'deployment-command', args: [], env: {} },
      operation,
      { host: 'example.test', port: 22 },
      identity
    ),
    startupError
  );
});

test('rebuild host-key approval normalizes PTY output and retries exactly once', async () => {
  const children = [fakePty(), fakePty()];
  const pauses = [];
  const hostKeys = {
    on() {},
    pause: async (...args) => pauses.push(args),
  };
  let spawnCount = 0;
  const manager = new DeploymentManager({
    root: '/unused',
    hostKeys,
    spawnProcess: () => children[spawnCount++],
  });
  const operation = {
    id: 'deployment-1',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
    secretRequired: false,
  };
  const destination = { host: 'example.test', port: 22 };
  const identity = { kind: 'deployment', action: 'rebuild', id: operation.id };
  const execution = manager.execute({ command: 'nixos-rebuild', args: [], env: {} }, operation, destination, identity);

  children[0].emitData(
    '\x1b[K[sudo] password for user: \r\nbuilding the system configuration...\r\n' +
      '\x1b[31mdebug1: Server host key: ssh-ed25519 SHA256:abc123\r\nHost key verification failed.\x1b[0m'
  );
  children[0].emitExit(255);
  await new Promise((resolve) => setImmediate(resolve));
  children[1].emitData('Host key verification failed.');
  children[1].emitExit(255);

  assert.equal(await execution, 255);
  assert.equal(spawnCount, 2);
  assert.equal(pauses.length, 1);
  assert.equal(
    pauses[0][0].stderr,
    '[sudo] password for user: \nbuilding the system configuration...\n' +
      'debug1: Server host key: ssh-ed25519 SHA256:abc123\nHost key verification failed.'
  );
  assert.deepEqual(pauses[0].slice(1), [destination, identity]);
});

test('deployment actions are always ready', () => {
  const status = {
    enabled: true,
    operation: 'idle',
    state: 'dirty',
    branch: 'main',
    localCommit: 'abc',
    remoteCommit: 'abc',
    deploymentOnlyChanges: true,
  };
  assert.equal(deploymentRepositoryReady(status), true);
  assert.equal(deploymentRepositoryReady({ ...status, deploymentOnlyChanges: false }), true);
  assert.equal(deploymentRepositoryReady({ ...status, remoteCommit: 'def' }), true);
  assert.equal(deploymentRepositoryReady({ ...status, branch: 'feature' }), true);
  assert.equal(deploymentRepositoryReady({ ...status, operation: 'applying' }), true);
  assert.equal(deploymentRepositoryReady({ ...status, enabled: false }), true);
  assert.equal(deploymentRepositoryReady({ ...status, state: 'conflicted' }), true);
  assert.equal(
    deploymentRepositoryReady({
      ...status,
      state: 'clean',
      deploymentOnlyChanges: false,
    }),
    true
  );
});

test('successful rebuild commits and pushes deployment configuration', async () => {
  const calls = [];
  const repository = {
    git: async (args) => {
      calls.push(args);
      return args[0] === 'status' ? ' M inventory/deployment.json\0' : '';
    },
    networkGit: async (args) => calls.push(args),
  };
  const manager = new DeploymentManager({ repository });

  await manager.finishDeployment('rebuild', 'web');

  assert.deepEqual(calls, [
    ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
    ['add', '-A', '--', 'inventory/deployment.json'],
    ['commit', '-m', '[web] rebuilt system', '--', 'inventory/deployment.json'],
    ['push', 'origin', 'HEAD:main'],
  ]);
});

test('final deployment push retains its deployment operation identity', async () => {
  let options;
  const repository = {
    git: async (args) => (args[0] === 'status' ? ' M inventory/deployment.json\0' : ''),
    networkGit: async (_args, value) => {
      options = value;
    },
  };
  const manager = new DeploymentManager({ repository });
  const operation = { kind: 'deployment', action: 'rebuild', id: 'deployment-1' };
  await manager.finishDeployment('rebuild', 'web', operation);
  assert.deepEqual(options.operation, operation);
});

test('successful deployment commits a generated flake lock', async () => {
  const calls = [];
  const repository = {
    git: async (args) => {
      calls.push(args);
      return args[0] === 'status' ? ' M inventory/deployment.json\0?? flake.lock\0' : '';
    },
    networkGit: async (args) => calls.push(args),
  };
  const manager = new DeploymentManager({ repository });

  await manager.finishDeployment('rebuild', 'web');

  assert.deepEqual(calls, [
    ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
    ['add', '-A', '--', 'inventory/deployment.json', 'flake.lock'],
    ['commit', '-m', '[web] rebuilt system', '--', 'inventory/deployment.json', 'flake.lock'],
    ['push', 'origin', 'HEAD:main'],
  ]);
});

test('anywhere deployment commits all changed paths beneath hosts/hardware', async () => {
  const calls = [];
  const repository = {
    git: async (args) => {
      calls.push(args);
      return args[0] === 'status'
        ? '?? hosts/hardware/disk-config.nix\0' +
            ' M hosts/hardware/web.nix\0' +
            'R  hosts/hardware/new.nix\0hosts/hardware/old.nix\0' +
            'C  hosts/hardware/copied.nix\0hosts/hardware/source.nix\0'
        : '';
    },
    networkGit: async (args) => calls.push(args),
  };
  const manager = new DeploymentManager({ repository });
  const files = [
    'hosts/hardware/disk-config.nix',
    'hosts/hardware/web.nix',
    'hosts/hardware/new.nix',
    'hosts/hardware/old.nix',
    'hosts/hardware/copied.nix',
    'hosts/hardware/source.nix',
  ];

  await manager.finishDeployment('anywhere', 'web');

  assert.deepEqual(calls, [
    ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
    ['add', '-A', '--', ...files],
    ['commit', '-m', '[web] deployed with generated hardware stack', '--', ...files],
    ['push', 'origin', 'HEAD:main'],
  ]);
});

for (const [action, file] of [
  ['anywhere', 'hosts-backup/configuration.nix'],
  ['anywhere', 'README.md'],
  ['rebuild', 'hosts/web.nix'],
  ['anywhere', 'inventory/machines/web.json'],
  ['rebuild', 'inventory/machines/web.json'],
]) {
  test(`${action} deployment completes with unapplied path ${file}`, async () => {
    const calls = [];
    const repository = {
      git: async (args) => {
        calls.push(args);
        return ` M ${file}\0`;
      },
      networkGit: async (args) => calls.push(args),
    };
    const manager = new DeploymentManager({ repository });

    await manager.finishDeployment(action, 'web');

    assert.deepEqual(calls, [
      ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
      ['add', '-A', '--', file],
      [
        'commit',
        '-m',
        action === 'anywhere' ? '[web] deployed with generated hardware stack' : '[web] rebuilt system',
        '--',
        file,
      ],
      ['push', 'origin', 'HEAD:main'],
    ]);
  });
}

test('Anywhere includes optional WireGuard extra files without changing disabled commands', () => {
  const deployment = { machine: 'web', target: 'root@rescue:22' };
  const plain = deploymentCommand('anywhere', deployment, {}, []);
  const managed = deploymentCommand('anywhere', deployment, {}, [], undefined, '/keys/stage-123');
  assert.ok(!plain.args.includes('--extra-files'));
  assert.deepEqual(managed.args.slice(-3), ['--extra-files', '/keys/stage-123', 'root@rescue']);
});

function managedDeploymentFixture() {
  const events = [];
  const installed = { serverIPv4: '10.20.30.1', managementIPv4: '10.20.30.10', sshPort: 22 };
  const desired = { serverIPv4: '10.20.30.2', managementIPv4: '10.20.30.20', sshPort: 2222 };
  const manager = new DeploymentManager({
    root: '/unused',
    repository: { git: async () => '' },
    wireguardInventory: { desired: async () => desired, prepareRebuild: async () => desired },
    wireguard: {
      identities: async () => {},
      installed: async () => installed,
      checkNetwork: async () => {},
      stage: async () => '/keys/stage-123',
      unstage: async (root) => events.push(['cleanup', root]),
      connect: async (_, settings) => {
        events.push(['connect', settings]);
        return `root@${settings.serverIPv4}:${settings.sshPort}`;
      },
      disconnect: async () => events.push(['disconnect']),
      markInstalled: async (_, settings) => events.push(['installed', settings]),
    },
    exec: async (command, args) => {
      events.push([command, args]);
      return { stdout: '' };
    },
  });
  manager.execute = async (spec, operation, destination) => {
    events.push(['execute', spec, destination]);
    return 0;
  };
  manager.finishDeployment = async () => events.push(['finish']);
  const operation = { id: 'test', action: 'rebuild', events: [], listeners: new Set(), nextEventId: 1 };
  const deployment = { machine: 'web', target: 'root@rescue:22', wireguard: {} };
  return { manager, operation, deployment, events, installed, desired };
}

test('a failed deployment never commits changes and clears prompts and credentials', async () => {
  const { manager, operation, deployment, events } = managedDeploymentFixture();
  manager.execute = async () => {
    operation.secretRequired = false;
    return 1;
  };
  manager.operation = operation;
  operation.secretRequired = true;
  operation.secretKind = 'sudo';
  await manager.run('rebuild', deployment, operation, {
    wheelPassword: 'private-password',
    sshKeyPassword: 'private-passphrase',
  });
  assert.equal(operation.state, 'failed');
  assert.match(operation.error, /exited with status 1/);
  assert.ok(!events.some(([kind]) => kind === 'finish'));
  assert.ok(events.some(([kind]) => kind === 'disconnect'));
  assert.ok(events.some(([kind]) => kind === 'cleanup'));
  assert.equal(operation.secretRequired, false);
  assert.equal(operation.secretKind, null);
  assert.equal(manager.vaultPassword, undefined);
  assert.equal(manager.sshKeyPassword, undefined);
  assert.equal(manager.child, null);
  assert.ok(operation.finishedAt);
});

test('a Git push failure after remote success remains a visible deployment failure', async () => {
  const { manager, operation, deployment, events } = managedDeploymentFixture();
  manager.finishDeployment = async () => {
    throw new Error('Push rejected by remote');
  };
  await manager.run('rebuild', deployment, operation);
  assert.equal(operation.state, 'failed');
  assert.equal(operation.error, 'Push rejected by remote');
  assert.ok(events.some(([kind]) => kind === 'execute'));
  assert.ok(events.some(([kind]) => kind === 'cleanup'));
  assert.ok(operation.finishedAt);
});

test('rebuild connects and probes installed state before deploying pending settings and reconnecting', async () => {
  const { manager, operation, deployment, events, installed, desired } = managedDeploymentFixture();
  await manager.run('rebuild', deployment, operation);
  assert.equal(operation.state, 'succeeded');
  assert.deepEqual(events[0], ['connect', installed]);
  assert.ok(events[1][1].includes('root@10.20.30.1'));
  const execution = events.find(([kind]) => kind === 'execute');
  assert.ok(execution[1].args.includes('root@10.20.30.1'));
  assert.deepEqual(execution[2], { host: '10.20.30.1', port: 22 });
  assert.deepEqual(events.filter(([kind]) => kind === 'connect')[1], ['connect', desired]);
  assert.ok(events.findIndex(([kind]) => kind === 'installed') < events.findIndex(([kind]) => kind === 'finish'));
});

test('failed deployment does not advance installed state and always cleans staged files', async () => {
  const { manager, operation, deployment, events } = managedDeploymentFixture();
  manager.execute = async () => {
    throw new Error('spawn failed');
  };
  await manager.run('anywhere', deployment, operation);
  assert.equal(operation.state, 'failed');
  assert.ok(!events.some(([kind]) => kind === 'installed'));
  assert.deepEqual(events.at(-1), ['cleanup', '/keys/stage-123']);
});

test('failed installed tunnel probes cannot fall back to direct SSH', async () => {
  const { manager, operation, deployment, events } = managedDeploymentFixture();
  manager.exec = async () => {
    throw new Error('unreachable');
  };
  await manager.run('rebuild', deployment, operation);
  assert.equal(operation.state, 'failed');
  assert.ok(!events.some(([kind]) => kind === 'execute'));
  assert.ok(!events.some(([kind]) => kind === 'installed'));
});

test('successful installation records state even when management connectivity or Git completion fails', async () => {
  const { manager, operation, deployment, events } = managedDeploymentFixture();
  manager.exec = async () => {
    throw new Error('boot pending');
  };
  manager.finishDeployment = async () => {
    throw new Error('push failed');
  };
  await manager.run('anywhere', deployment, operation);
  assert.equal(operation.installed, true);
  assert.match(operation.managementConnection, /unreachable/);
  assert.ok(events.some(([kind]) => kind === 'installed'));
  assert.deepEqual(events.at(-1), ['cleanup', '/keys/stage-123']);
});

test('custom connection precedes remote access for Anywhere and rebuild, and failures stop deployment', async () => {
  for (const action of ['anywhere', 'rebuild']) {
    for (const fail of [false, true]) {
      const { manager, operation, deployment, events } = managedDeploymentFixture();
      manager.wireguardInventory.prepareAnywhere = manager.wireguardInventory.desired;
      deployment.customWireguard = 'saved-reference';
      manager.wireguard.connectCustom = async (id) => {
        events.push(['custom', id]);
        if (fail) throw new Error('custom connection failed');
      };
      await manager.run(action, deployment, operation);
      assert.deepEqual(events[0], ['custom', 'saved-reference']);
      assert.equal(operation.state, fail ? 'failed' : 'succeeded');
      assert.equal(
        events.some(([kind]) => kind === 'execute'),
        !fail
      );
    }
  }
});

test('first rebuild installs the private key over existing SSH before switching', async () => {
  const { manager, operation, deployment, events, desired } = managedDeploymentFixture();
  manager.wireguard.installed = async () => null;
  desired.privateKeyFile = '/var/lib/wireguard/privatekey';
  deployment.sudo = true;
  await manager.run('rebuild', deployment, operation);
  assert.equal(operation.state, 'succeeded');
  const commands = events.filter(([kind]) => kind === 'execute').map(([, spec]) => spec);
  assert.deepEqual(
    commands.map((spec) => spec.command),
    ['scp', 'ssh', 'ssh', 'nixos-rebuild']
  );
  assert.ok(commands[0].args.includes('/keys/stage-123/var/lib/wireguard/privatekey'));
  assert.match(commands[1].args.at(-1), /sudo install -D -m 600/);
  assert.match(commands[2].args.at(-1), /rm -f/);
  assert.ok(commands[3].args.includes('root@rescue'));
  assert.deepEqual(
    events.find(([kind]) => kind === 'connect'),
    ['connect', desired]
  );
  assert.deepEqual(events.at(-1), ['cleanup', '/keys/stage-123']);
});

test('failed first-rebuild key transfer prevents switch and installed-state advancement', async () => {
  const { manager, operation, deployment, events, desired } = managedDeploymentFixture();
  manager.wireguard.installed = async () => null;
  desired.privateKeyFile = '/var/lib/wireguard/privatekey';
  manager.execute = async (spec) => {
    events.push(['command', spec.command]);
    return spec.command === 'scp' ? 1 : 0;
  };
  await manager.run('rebuild', deployment, operation);
  assert.equal(operation.state, 'failed');
  assert.ok(!events.some(([kind]) => kind === 'installed'));
  assert.ok(!events.some(([kind, command]) => kind === 'command' && command === 'nixos-rebuild'));
  assert.deepEqual(events.at(-1), ['cleanup', '/keys/stage-123']);
});

test('custom rebuild retains configured target and never connects generated management', async () => {
  const { manager, operation, deployment, events } = managedDeploymentFixture();
  deployment.customWireguard = 'saved-reference';
  deployment.rebuildConnection = 'custom';
  manager.wireguard.connectCustom = async () => events.push(['custom']);
  await manager.run('rebuild', deployment, operation);
  assert.equal(operation.state, 'succeeded');
  assert.ok(events.some(([kind]) => kind === 'custom'));
  assert.ok(!events.some(([kind]) => kind === 'connect' || kind === 'ssh'));
  assert.ok(events.find(([kind]) => kind === 'execute')[1].args.includes('root@rescue'));
  assert.ok(events.some(([kind]) => kind === 'installed'));
});

test('generated rebuild skips custom connection and uses installed management target', async () => {
  const { manager, operation, deployment, events } = managedDeploymentFixture();
  deployment.customWireguard = 'saved-reference';
  deployment.rebuildConnection = 'generated';
  manager.wireguard.connectCustom = async () => assert.fail('custom tunnel must not connect');
  await manager.run('rebuild', deployment, operation);
  assert.equal(operation.state, 'succeeded');
  assert.ok(events.find(([kind]) => kind === 'execute')[1].args.includes('root@10.20.30.1'));
});

test('generated rebuild requires installed management state', async () => {
  const { manager, operation, deployment, events } = managedDeploymentFixture();
  deployment.rebuildConnection = 'generated';
  manager.wireguard.installed = async () => null;
  await manager.run('rebuild', deployment, operation);
  assert.equal(operation.state, 'failed');
  assert.match(operation.error, /not installed/);
  assert.ok(!events.some(([kind]) => kind === 'execute'));
});

test('rebuild connection is validated and preserved in deployment inventory', () => {
  const deployment = { machine: 'web', target: 'root@host:22', rebuildConnection: 'custom' };
  assert.match(validateDeployment(deployment), /requires a custom/);
  deployment.customWireguard = 'saved-reference';
  assert.equal(validateDeployment(deployment), null);
  assert.equal(normalizeDeployment(deployment).rebuildConnection, 'custom');
  assert.match(validateDeployment({ ...deployment, rebuildConnection: 'invalid' }), /rebuildConnection/);
});

test('vault sudo password is used once and never enters public operation events', async () => {
  const child = fakePty();
  const manager = new DeploymentManager({ root: '/unused', spawnProcess: () => child });
  const operation = {
    id: 'vault-test',
    state: 'running',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
    secretRequired: false,
    secretKind: null,
  };
  manager.operation = operation;
  manager.vaultPassword = 'stored-secret';
  const execution = manager.execute(
    { command: 'deployment-command', args: [], env: {} },
    operation,
    { host: 'example.test', port: 22 },
    { kind: 'deployment', action: 'rebuild', id: operation.id }
  );
  child.emitData('[sudo] password for admin: ');
  assert.deepEqual(child.writes, ['stored-secret\n']);
  assert.equal(operation.secretRequired, false);
  assert.equal(manager.vaultPassword, undefined);
  assert.ok(!JSON.stringify(manager.publicOperation()).includes('stored-secret'));
  child.emitData('\n[sudo] password for admin: ');
  assert.equal(operation.secretRequired, true);
  assert.deepEqual(child.writes, ['stored-secret\n']);
  child.emitExit(0);
  await execution;
});

test('vault SSH key passphrase is used once and never enters public operation events', async () => {
  const child = fakePty();
  const manager = new DeploymentManager({ root: '/unused', spawnProcess: () => child });
  const operation = {
    id: 'vault-test',
    state: 'running',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
    secretRequired: false,
    secretKind: null,
  };
  manager.operation = operation;
  manager.sshKeyPassword = 'stored-secret';
  const execution = manager.execute(
    { command: 'deployment-command', args: [], env: {} },
    operation,
    { host: 'example.test', port: 22 },
    { kind: 'deployment', action: 'rebuild', id: operation.id }
  );
  child.emitData("Enter passphrase for key '/global/key': ");
  assert.deepEqual(child.writes, ['stored-secret\n']);
  assert.equal(operation.secretRequired, false);
  assert.equal(manager.sshKeyPassword, undefined);
  assert.ok(!JSON.stringify(manager.publicOperation()).includes('stored-secret'));
  child.emitData("\nEnter passphrase for key '/global/key': ");
  assert.equal(operation.secretRequired, true);
  assert.deepEqual(child.writes, ['stored-secret\n']);
  child.emitExit(0);
  await execution;
});

test('deployments keep the configured global identity and clear vault credentials after failure', async () => {
  const manager = new DeploymentManager({ root: '/unused', key: '/original/key' });
  const operation = { events: [], listeners: new Set(), nextEventId: 1 };
  let identity;
  manager.execute = async () => {
    identity = manager.key;
    throw new Error('Remote failed');
  };
  await manager.run('rebuild', { machine: 'test', target: 'root@host:22' }, operation, {
    sshKey: 'ignored-legacy-key',
    sshKeyPassword: 'key-passphrase',
    wheelPassword: 'vault-password',
  });
  assert.equal(operation.state, 'failed');
  assert.equal(identity, '/original/key');
  assert.equal(manager.key, '/original/key');
  assert.equal(manager.vaultPassword, undefined);
  assert.equal(manager.sshKeyPassword, undefined);
});

for (const rejected of [false, true]) {
  test(`remote sudo validation ${rejected ? 'falls back to the current password' : 'accepts the vault password'}`, async () => {
    const child = fakePty();
    let command;
    const manager = new DeploymentManager({
      root: '/unused',
      key: '/global/key',
      spawnProcess: (executable, args) => {
        command = { executable, args };
        return child;
      },
    });
    const operation = {
      id: 'sudo-validation',
      state: 'running',
      events: [],
      listeners: new Set(),
      nextEventId: 1,
      secretRequired: false,
      secretKind: null,
    };
    manager.operation = operation;
    manager.vaultPassword = 'new-vault-password';
    const validation = manager.validateSudoPassword(
      { target: 'admin@host:2222' },
      operation,
      { host: 'host', port: 2222 },
      { kind: 'deployment', action: 'rebuild', id: operation.id }
    );
    assert.deepEqual(command, {
      executable: 'ssh',
      args: [
        '-tt',
        '-p',
        '2222',
        '-i',
        '/global/key',
        '-o',
        'IdentitiesOnly=yes',
        'admin@host',
        "sudo -k -p '[sudo] password: ' -v",
      ],
    });
    child.emitData('[sudo] password: ');
    assert.deepEqual(child.writes, ['new-vault-password\n']);
    if (rejected) {
      child.emitData('\nSorry, try again.\n[sudo] password: ');
      assert.equal(operation.secretRequired, true);
      manager.submitSecret(operation.id, 'current-password');
    }
    child.emitExit(0);
    await validation;
    const accepted = rejected ? 'current-password' : 'new-vault-password';
    assert.equal(manager.vaultPassword, accepted);
    assert.equal(manager.sudoPassword, undefined);
    const rebuild = manager.execute(
      { command: 'nixos-rebuild', args: [], env: {} },
      operation,
      { host: 'host', port: 2222 },
      { kind: 'deployment', action: 'rebuild', id: operation.id }
    );
    child.emitData('Password: ');
    assert.equal(child.writes.at(-1), `${accepted}\n`);
    assert.equal(operation.secretRequired, false);
    assert.ok(!JSON.stringify(manager.publicOperation()).includes(accepted));
    child.emitExit(0);
    await rebuild;
  });
}

const systemPath = `/nix/store/${'a'.repeat(32)}-nixos-system-web-26.11`;

for (const action of ['anywhere', 'rebuild']) {
  for (const exitCode of [0, 1]) {
    test(`${action} stores the locally evaluated system only after remote success (${exitCode})`, async (t) => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-version-'));
      t.after(() => fs.rm(root, { recursive: true, force: true }));
      await fs.writeFile(
        path.join(root, 'flake.lock'),
        JSON.stringify({
          root: 'root',
          nodes: { root: { inputs: { nixpkgs: 'pkgs' } }, pkgs: { locked: { rev: 'revision-a' } } },
        })
      );
      assert.equal(await readNixpkgsRevision(root), 'revision-a');
      const saved = [];
      let deployed = false;
      let evaluations = 0;
      const manager = new DeploymentManager({
        root,
        repository: { git: async () => '' },
        saveDeployedSystem: async (...args) => saved.push(args),
        exec: async (command, args, options) => {
          assert.equal(deployed, true);
          evaluations++;
          assert.equal(command, 'nix');
          assert.deepEqual(args, [
            'eval',
            '--raw',
            'path:.#nixosConfigurations."web".config.system.build.toplevel.outPath',
          ]);
          assert.deepEqual(options, { cwd: root });
          return { stdout: `${systemPath}\n` };
        },
      });
      manager.execute = async (spec) => {
        assert.equal(spec.command, action === 'anywhere' ? 'nixos-anywhere' : 'nixos-rebuild');
        deployed = exitCode === 0;
        return exitCode;
      };
      const deployment = { machine: 'web', target: 'root@host:22' };
      const operation = { id: 'test', events: [], listeners: new Set(), nextEventId: 1 };
      await manager.run(action, deployment, operation);
      assert.equal(operation.state, exitCode === 0 ? 'succeeded' : 'failed');
      assert.equal(saved.length, exitCode === 0 ? 1 : 0);
      assert.equal(evaluations, exitCode === 0 ? 1 : 0);
      if (saved.length) {
        assert.deepEqual(saved[0][0], deployment);
        assert.equal(saved[0][1].systemPath, systemPath);
        assert.equal(saved[0][1].nixpkgsRevision, 'revision-a');
        assert.equal(saved[0][1].action, action);
        assert.ok(!Number.isNaN(Date.parse(saved[0][1].deployedAt)));
        assert.deepEqual(
          normalizeDeployment({ ...deployment, deployedSystem: saved[0][1] }).deployedSystem,
          saved[0][1]
        );
      }
    });
  }
}

for (const failure of ['command', 'invalid-output']) {
  test(`local system path failure (${failure}) still stores the locked revision`, async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-version-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    await fs.writeFile(
      path.join(root, 'flake.lock'),
      JSON.stringify({
        root: 'root',
        nodes: {
          root: { inputs: { nixpkgs: ['template', 'nixpkgs'] } },
          template: { inputs: { nixpkgs: 'pkgs' } },
          pkgs: { locked: { rev: 'revision-a' } },
        },
      })
    );
    const saved = [];
    const manager = new DeploymentManager({
      root,
      repository: { git: async () => '' },
      saveDeployedSystem: async (...args) => saved.push(args),
      exec: async () => {
        if (failure === 'command') throw new Error('Nix evaluation failed');
        return { stdout: '/not/a/system/path' };
      },
    });
    manager.execute = async () => 0;
    const operation = { id: 'test', events: [], listeners: new Set(), nextEventId: 1 };
    await manager.run('rebuild', { machine: 'web', target: 'root@host:22' }, operation);
    assert.equal(operation.state, 'succeeded');
    assert.equal(saved[0][1].nixpkgsRevision, 'revision-a');
    assert.equal(saved[0][1].systemPath, undefined);
  });
}

test('missing lock preserves deployment success and reports a warning', async () => {
  const manager = new DeploymentManager({
    root: '/nonexistent/nixson-test-repository',
    repository: { git: async () => '' },
    saveDeployedSystem: async () => assert.fail('must not overwrite the stored version'),
  });
  manager.execute = async () => 0;
  const operation = { id: 'test', events: [], listeners: new Set(), nextEventId: 1 };
  await manager.run('rebuild', { machine: 'web', target: 'root@host:22' }, operation);
  assert.equal(operation.state, 'succeeded');
  assert.ok(operation.events.some((event) => event.data.text?.includes('could not store system version')));
});

for (const result of ['success', 'ssh-debug', 'unreachable', 'missing-revision', 'invalid-json', 'no-json']) {
  test(`live version check: ${result}`, async () => {
    const saved = [];
    const manager = new DeploymentManager({
      repository: { git: async () => '' },
      saveDeployedSystem: async (...args) => saved.push(args),
    });
    manager.execute = async (spec) => {
      assert.equal(spec.command, 'ssh');
      assert.equal(spec.args.at(-1), 'nixos-version --json');
      if (result === 'unreachable') return 255;
      if (result === 'ssh-debug') {
        spec.onOutput('debug1: OpenSSH connecting\r\nPassword: \r\n\x1b[32m{"kernelVersion":"6.18.63",');
        spec.onOutput('"nixosVersion":"26.11","nixpkgsRevision":"running-revision","specialisations":[]}\x1b[0m\r\n');
        spec.onOutput('debug1: Exit status 0\r\n');
      } else if (result === 'invalid-json') {
        spec.onOutput('{"nixpkgsRevision":broken}\r\n');
      } else if (result === 'no-json') {
        spec.onOutput('debug1: Exit status 0\r\n');
      } else {
        spec.onOutput(JSON.stringify(result === 'success' ? { nixpkgsRevision: 'running-revision' } : {}));
      }
      return 0;
    };
    const operation = { id: 'test', events: [], listeners: new Set(), nextEventId: 1 };
    await manager.run('check', { machine: 'web', target: 'root@host:22' }, operation);
    const succeeded = result === 'success' || result === 'ssh-debug';
    assert.equal(operation.state, succeeded ? 'succeeded' : 'failed');
    assert.equal(saved.length, succeeded ? 1 : 0);
    if (saved.length) {
      assert.equal(saved[0][1].nixpkgsRevision, 'running-revision');
      assert.ok(saved[0][1].checkedAt);
    }
  });
}

test('batch rebuilds run sequentially under one repository lock and retain failures', async () => {
  let locks = 0;
  let unlocks = 0;
  let unlocked = false;
  const manager = new DeploymentManager({
    wireguard: {
      async withUnlocked(password, work) {
        assert.equal(password, 'batch-vault-password');
        unlocks++;
        unlocked = true;
        try {
          return await work();
        } finally {
          unlocked = false;
        }
      },
    },
    coordinator: {
      operation: 'idle',
      async withRepository(kind, run) {
        assert.equal(kind, 'deploying');
        locks++;
        await run();
      },
    },
  });
  const batch = ['first', 'second'].map((machine) => ({
    deployment: { machine },
    credentials: { wheelPassword: `${machine}-secret` },
  }));
  const seen = [];
  let running = false;
  manager.run = async (action, deployment, operation, credentials) => {
    assert.equal(running, false);
    assert.equal(unlocked, true);
    running = true;
    assert.equal(action, 'rebuild');
    assert.equal(operation.machine, deployment.machine);
    assert.equal(operation.error, null);
    assert.equal(credentials.wheelPassword, `${deployment.machine}-secret`);
    seen.push(deployment.machine);
    await Promise.resolve();
    operation.state = deployment.machine === 'first' ? 'failed' : 'succeeded';
    operation.error = deployment.machine === 'first' ? 'Remote failure' : null;
    running = false;
  };
  const completed = new Promise((resolve) => {
    const emit = manager.emit.bind(manager);
    manager.emit = (type, data, operation) => {
      emit(type, data, operation);
      if (type === 'complete') resolve(data);
    };
  });
  const { id } = await manager.start('rebuild', batch[0].deployment, {}, batch, 'batch-vault-password');
  const operation = await completed;
  assert.equal(operation.id, id);
  assert.equal(locks, 1);
  assert.equal(unlocks, 1);
  assert.equal(unlocked, false);
  assert.deepEqual(seen, ['first', 'second']);
  assert.equal(operation.state, 'failed');
  assert.deepEqual(operation.results, [
    { machine: 'first', state: 'failed', error: 'Remote failure' },
    { machine: 'second', state: 'succeeded', error: null },
  ]);
  assert.deepEqual(
    batch.map((entry) => entry.credentials),
    [{}, {}]
  );
  assert.doesNotMatch(JSON.stringify(operation), /first-secret|second-secret|wheelPassword|batch-vault-password/);
});

test('reconnecting restores current deployment state without replaying resolved prompts', () => {
  let pending = null;
  const manager = new DeploymentManager({
    hostKeys: Object.assign(new EventEmitter(), {
      publicRequest: () => pending,
    }),
  });
  manager.operation = {
    id: 'reconnect',
    state: 'running',
    secretRequired: true,
    secretKind: 'sudo',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
  };
  const stale = { id: 'stale', operation: { kind: 'deployment', id: 'reconnect' } };
  manager.emit('password-required', { kind: 'ssh-key' });
  manager.emit('host-key-approval-required', stale);
  manager.emit('status', { state: 'waiting-for-host-key' });
  manager.emit('log', { stream: 'stdout', text: 'retained output' });
  const events = [];
  let unsubscribe = manager.subscribe('reconnect', 0, (event) => events.push(event));
  assert.deepEqual(
    events.map((event) => event.type),
    ['log', 'status']
  );
  assert.equal(events.at(-1).data.state, 'running');
  assert.equal(events.at(-1).data.secretKind, 'sudo');
  manager.emit('password-required', { kind: 'sudo' });
  assert.equal(events.at(-1).type, 'password-required');
  unsubscribe();

  pending = { ...stale, id: 'current' };
  manager.operation.state = 'waiting-for-host-key';
  manager.operation.secretRequired = false;
  events.length = 0;
  unsubscribe = manager.subscribe('reconnect', 4, (event) => events.push(event));
  assert.deepEqual(
    events.map((event) => event.type),
    ['host-key-approval-required', 'status']
  );
  assert.equal(events[0].data.id, 'current');
  assert.equal(events[1].data.state, 'waiting-for-host-key');
  unsubscribe();

  pending = null;
  manager.operation.state = 'failed';
  manager.operation.error = 'Host-key approval expired';
  events.length = 0;
  unsubscribe = manager.subscribe('reconnect', 0, (event) => events.push(event));
  assert.deepEqual(
    events.map((event) => event.type),
    ['log', 'complete']
  );
  assert.equal(events.at(-1).data.error, 'Host-key approval expired');
  unsubscribe();
});

test('submitted passwords never reach live or replayed PTY logs, including split echoes', async () => {
  const child = fakePty();
  const manager = new DeploymentManager({ root: '/unused', spawnProcess: () => child });
  const operation = {
    id: 'redaction-test',
    state: 'running',
    secretRequired: true,
    secretKind: 'sudo',
    events: [],
    listeners: new Set(),
    nextEventId: 1,
  };
  manager.operation = operation;
  const live = [];
  operation.listeners.add((event) => live.push(event));
  const completed = manager.execute(
    { command: 'ssh', args: [], env: {} },
    operation,
    { host: 'example', port: 22 },
    { action: 'rebuild' }
  );
  manager.submitSecret(operation.id, 'echoed-password');
  child.emitData('echoed-');
  child.emitData('password\n');
  child.emitExit(0);
  assert.equal(await completed, 0);
  assert.doesNotMatch(JSON.stringify(live), /echoed-password|echoed-/);
  assert.doesNotMatch(JSON.stringify(operation.events), /echoed-password|echoed-/);
  assert.match(JSON.stringify(operation.events), /\[redacted\]/);
});
