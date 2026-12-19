import { promises as fs } from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import * as pty from 'node-pty';
import { secretOutput } from './secret-output.js';
import { can_anywhere, can_rebuild, changedPaths, httpError, is_dirty, parseStatus } from './repository.js';

const execFileAsync = promisify(execFile);
const MAX_EVENTS = 1000;
const PROMPT = /(?:sudo[^\n]*password|password[^\n]*:)[ \t]*$/i;
const SUDO_PROMPT = /sudo[^\n]*password/i;
const SSH_KEY_PROMPT = /enter passphrase for key[^\n]*:[ \t]*$/i;
const PERMISSION_DENIED = /permission denied/i;

function plainPtyOutput(value) {
  return stripVTControlCharacters(value).replaceAll('\r\n', '\n').replaceAll('\r', '\n').replaceAll('\x1b', '');
}

export function normalizeDeployment(value) {
  return {
    machine: value.machine,
    target: value.target,
    sudo: value.sudo ?? false,
    askSudoPassword: value.askSudoPassword ?? false,
    ...(value.customWireguard ? { customWireguard: value.customWireguard } : {}),
    ...(value.rebuildConnection ? { rebuildConnection: value.rebuildConnection } : {}),
    ...(value.wireguard ? { wireguard: value.wireguard } : {}),
    ...(value.deployedSystem ? { deployedSystem: value.deployedSystem } : {}),
  };
}

export function validateDeployment(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Deployment must be an object';
  if (typeof value.machine !== 'string' || !value.machine) return 'machine is required';
  if (typeof value.target !== 'string' || !/^[^@\s]+@(?:\[[^\]]+\]|[^:\s]+):[0-9]+$/.test(value.target))
    return 'target must use the format user@host:port';
  const port = Number(value.target.slice(value.target.lastIndexOf(':') + 1));
  if (!Number.isInteger(port) || port < 1 || port > 65535) return 'target port must be between 1 and 65535';
  if (value.sudo !== undefined && typeof value.sudo !== 'boolean') return 'sudo must be a boolean';
  if (value.askSudoPassword !== undefined && typeof value.askSudoPassword !== 'boolean')
    return 'askSudoPassword must be a boolean';
  if (value.askSudoPassword === true && value.sudo !== true) return 'askSudoPassword requires sudo';
  if (
    value.customWireguard !== undefined &&
    value.customWireguard !== null &&
    typeof value.customWireguard !== 'string'
  )
    return 'customWireguard must be a configuration string or null';
  if (value.rebuildConnection !== undefined && !['auto', 'custom', 'generated'].includes(value.rebuildConnection))
    return 'rebuildConnection must be auto, custom or generated';
  if (value.rebuildConnection === 'custom' && !value.customWireguard)
    return 'Custom rebuild connection requires a custom WireGuard configuration';
  return null;
}

export function parseTarget(target) {
  const separator = target.lastIndexOf(':');
  return { host: target.slice(0, separator), port: target.slice(separator + 1) };
}

export function deploymentRepositoryReady() {
  return true;
}

export function deploymentCommand(action, deployment, env = process.env, sshOptions = [], key, extraFiles) {
  const { host, port } = parseTarget(deployment.target);
  const flake = `path:.#${deployment.machine}`;

  if (action === 'anywhere') {
    const anywhereEnv = { ...env };
    delete anywhereEnv.NIX_SSHOPTS;

    const args = [];

    if (key) {
      args.push('-i', key, '--ssh-option', 'IdentitiesOnly=yes');
    }

    args.push(
      '--flake',
      flake,
      '--generate-hardware-config',
      'nixos-generate-config',
      `./hosts/hardware/${deployment.machine}.nix`,
      '--ssh-port',
      port
    );

    for (let i = 0; i < sshOptions.length; i++) {
      const option = sshOptions[i];

      if (option === '-o') {
        args.push('--ssh-option', sshOptions[++i]);
      } else if (option.startsWith('-o ')) {
        args.push('--ssh-option', option.slice(3));
      }
    }

    if (extraFiles) args.push('--extra-files', extraFiles);
    args.push(host);

    return {
      command: 'nixos-anywhere',
      args,
      env: anywhereEnv,
    };
  }

  if (key) sshOptions = [...sshOptions, '-i', `'${key.replaceAll("'", "'\"'\"'")}'`, '-o', 'IdentitiesOnly=yes'];
  const args = ['switch', '--flake', flake, '--target-host', host];

  if (deployment.sudo) args.push('--sudo');
  if (deployment.askSudoPassword) args.push('--ask-sudo-password');

  return {
    command: 'nixos-rebuild',
    args,
    env: {
      ...env,
      NIX_SSHOPTS: [`-p ${port}`, ...sshOptions].join(' '),
    },
  };
}

export class DeploymentManager {
  constructor({
    coordinator,
    repository,
    root,
    key,
    hostKeys,
    wireguard,
    wireguardInventory,
    exec = execFileAsync,
    spawnProcess = pty.spawn,
    saveDeployedSystem,
  }) {
    this.coordinator = coordinator;
    this.repository = repository;
    this.root = root;
    this.key = key;
    this.spawnProcess = spawnProcess;
    this.hostKeys = hostKeys;
    this.wireguard = wireguard;
    this.wireguardInventory = wireguardInventory;
    this.exec = exec;
    this.saveDeployedSystem = saveDeployedSystem;
    this.operation = null;
    this.child = null;
    this.outputSecrets = new Set();
    this.hostKeys?.on('required', (request) => {
      if (request.operation.kind !== 'deployment') return;
      const operation = this.operation;
      if (!operation || operation.id !== request.operation.id) return;
      operation.state = 'waiting-for-host-key';
      operation.secretRequired = false;
      operation.secretKind = null;
      this.emit('host-key-approval-required', request, operation);
      this.emit('status', this.publicOperation(), operation);
    });
    this.hostKeys?.on('resolved', (request, decision) => {
      if (request.operation.kind !== 'deployment') return;
      const operation = this.operation;
      if (!operation || operation.id !== request.operation.id) return;
      if (decision === 'approved') {
        operation.state = 'running';
        this.emit('status', this.publicOperation(), operation);
      }
    });
  }

  publicOperation() {
    if (!this.operation) return null;
    const { events, listeners, ...operation } = this.operation;
    return operation;
  }

  async start(action, deployment, credentials = {}, batch = null, vaultPassword) {
    if (
      this.coordinator.operation !== 'idle' ||
      this.coordinator.inventoryReads > 0 ||
      this.coordinator.inventoryWrites > 0
    )
      throw httpError(409, 'Another operation is in progress');
    const id = crypto.randomUUID();
    this.operation = {
      id,
      machine: deployment.machine,
      action,
      state: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      exitCode: null,
      error: null,
      failureReason: null,
      secretRequired: false,
      secretKind: null,
      events: [],
      listeners: new Set(),
      nextEventId: 1,
    };
    this.emit('status', this.publicOperation(), this.operation);
    void this.coordinator
      .withRepository('deploying', async () => {
        const work = async () => {
          const operation = this.operation;
          if (!batch) return this.run(action, deployment, operation, credentials);
          operation.results = [];
          for (const entry of batch) {
            Object.assign(operation, {
              machine: entry.deployment.machine,
              state: 'running',
              finishedAt: null,
              exitCode: null,
              error: null,
              failureReason: null,
              installed: false,
              managementConnection: null,
            });
            this.emit('status', this.publicOperation(), operation);
            this.emit(
              'log',
              {
                stream: 'stdout',
                text: `${action === 'check' ? 'Checking' : 'Rebuilding'} ${operation.machine}\n`,
              },
              operation
            );
            await this.run(action, entry.deployment, operation, entry.credentials);
            operation.results.push({ machine: operation.machine, state: operation.state, error: operation.error });
            // Release each machine's credentials as soon as its rebuild finishes.
            entry.credentials = {};
          }
          if (operation.results.some((result) => result.state === 'failed')) {
            operation.state = 'failed';
            operation.error = 'One or more operations failed. See the per-machine results.';
          }
        };
        try {
          return vaultPassword && this.wireguard?.withUnlocked
            ? await this.wireguard.withUnlocked(vaultPassword, work)
            : await work();
        } finally {
          vaultPassword = undefined;
        }
      })
      .catch((error) => {
        this.operation.state = 'failed';
        this.operation.error = error.message;
        this.operation.finishedAt = new Date().toISOString();
      })
      .then(() => this.emit('complete', this.publicOperation(), this.operation));
    return { id };
  }

  async run(action, deployment, operation, credentials = {}) {
    let staging;
    let managed = false;
    let remoteSucceeded = false;
    this.outputSecrets = new Set([credentials.wheelPassword, credentials.sshKeyPassword].filter(Boolean));
    try {
      if (deployment.wireguard || deployment.rebuildConnection === 'generated') this.wireguard?.requireUnlock?.();
      this.vaultPassword = credentials.wheelPassword;
      this.sshKeyPassword = credentials.sshKeyPassword;
      const customRebuild = action !== 'anywhere' && deployment.rebuildConnection === 'custom';
      const generatedRebuild = action !== 'anywhere' && deployment.rebuildConnection === 'generated';
      if (customRebuild) await this.wireguard?.disconnect(deployment.machine);
      if (generatedRebuild && deployment.customWireguard)
        await this.wireguard?.disconnect(`custom:${deployment.customWireguard}`);
      if (deployment.customWireguard && !generatedRebuild) {
        if (!this.wireguard) throw new Error('WireGuard service is unavailable');
        await this.wireguard.connectCustom(deployment.customWireguard);
      }
      const settings =
        action !== 'check' && this.wireguardInventory
          ? await (action === 'anywhere'
              ? this.wireguardInventory.prepareAnywhere(deployment.machine)
              : this.wireguardInventory.prepareRebuild(deployment.machine))
          : null;
      let target = deployment;
      const installed = action !== 'anywhere' ? await this.wireguard?.installed(deployment.machine) : null;
      if (generatedRebuild && !installed?.serverIPv4)
        throw new Error('Generated WireGuard connection is not installed; deploy using the existing target first');
      managed = Boolean(settings || installed);
      if (managed) {
        const status = parseStatus(
          await this.repository.git(['status', '--porcelain=v1', '-z', '--untracked-files=all'])
        );
        const eligible = action === 'anywhere' ? can_anywhere : can_rebuild;
        if (!eligible(status)) throw new Error('Apply inventory changes before deploying WireGuard');
        if (action !== 'check') await this.wireguard.identities(deployment.machine, settings || installed);
        if (action === 'anywhere') {
          await this.wireguard.checkNetwork(deployment.machine, settings);
          staging = await this.wireguard.stage(deployment.machine, settings);
        } else if (installed?.serverIPv4 && !customRebuild) {
          target = { ...deployment, target: await this.wireguard.connect(deployment.machine, installed) };
          await this.probe(target.target, operation);
        } else if (settings && !installed?.serverIPv4) {
          await this.wireguard.checkNetwork(deployment.machine, settings);
          staging = await this.wireguard.stage(deployment.machine, settings);
          await this.installWireGuardKey(deployment, settings, staging, operation);
        } else if (!customRebuild) {
          throw new Error(
            'Installed WireGuard connection is unknown. Restore the key volume or install through rescue with Anywhere.'
          );
        }
      }
      if (action === 'check') {
        const { host, port } = parseTarget(target.target);
        const options = [...(this.hostKeys?.sshOptions() || [])];
        if (this.key) options.push('-i', this.key, '-o', 'IdentitiesOnly=yes');
        let output = '';
        const code = await this.execute(
          {
            command: 'ssh',
            args: ['-p', port, ...options, '-o', 'ConnectTimeout=10', host, 'nixos-version --json'],
            env: process.env,
            onOutput: (text) => {
              output += text;
            },
          },
          operation,
          { host: host.replace(/^.*@/, '').replace(/^\[|\]$/g, ''), port: Number(port) },
          { kind: 'deployment', action, id: operation.id }
        );
        if (code !== 0) throw new Error(`Version query exited with status ${code}`);
        const response = plainPtyOutput(output)
          .split('\n')
          .find((line) => line.trimStart().startsWith('{'));
        if (!response) throw new Error('Running system did not report version JSON');
        const version = JSON.parse(response);
        if (typeof version.nixpkgsRevision !== 'string' || !version.nixpkgsRevision)
          throw new Error('Running system did not report a nixpkgs revision');
        await this.saveDeployedSystem(deployment, {
          ...deployment.deployedSystem,
          nixpkgsRevision: version.nixpkgsRevision,
          checkedAt: new Date().toISOString(),
        });
        await this.finishDeployment(action, deployment.machine, { kind: 'deployment', action, id: operation.id });
        operation.state = 'succeeded';
        operation.exitCode = code;
        return;
      }
      const spec = deploymentCommand(action, target, process.env, this.hostKeys?.sshOptions() || [], this.key, staging);
      const parsedTarget = parseTarget(target.target);
      const destination = {
        host: parsedTarget.host.replace(/^.*@/, '').replace(/^\[|\]$/g, ''),
        port: Number(parsedTarget.port),
      };
      const identity = { kind: 'deployment', action, id: operation.id };
      if (action === 'rebuild' && target.sudo && target.askSudoPassword && this.vaultPassword) {
        await this.validateSudoPassword(target, operation, destination, identity);
      }
      const code = await this.execute(spec, operation, destination, identity);
      if (operation.secretRequired) throw new Error('Command exited while awaiting a password');
      if (code !== 0) throw new Error(`Command exited with status ${code}`);
      remoteSucceeded = true;
      if (settings) {
        // Advance on remote success, independently of later connectivity/Git errors.
        await this.wireguard.markInstalled(deployment.machine, settings);
        operation.installed = true;
        try {
          if (!customRebuild) {
            const managementTarget = await this.wireguard.connect(deployment.machine, settings);
            await this.probe(managementTarget, operation);
            target = { ...deployment, target: managementTarget };
            operation.managementConnection = 'connected';
          }
        } catch (error) {
          await this.wireguard.disconnect(deployment.machine);
          operation.managementConnection = error.message;
          this.emit(
            'log',
            {
              stream: 'stderr',
              text: `System deployed; management connection pending: ${error.message}\n`,
            },
            operation
          );
        }
      }
      if (!settings && deployment.wireguard && this.wireguard) {
        await this.wireguard.markInstalled(deployment.machine, null);
        await this.wireguard.disconnect(deployment.machine);
      }
      if (this.saveDeployedSystem) {
        try {
          const nixpkgsRevision = await readNixpkgsRevision(this.root);
          const systemPath = await this.readDeployedSystem(deployment).catch(() => undefined);
          await this.saveDeployedSystem(deployment, {
            ...(systemPath ? { systemPath } : {}),
            nixpkgsRevision,
            deployedAt: new Date().toISOString(),
            action,
          });
        } catch (error) {
          this.emit(
            'log',
            {
              stream: 'stderr',
              text: `System deployed; could not store system version: ${error.message}\n`,
            },
            operation
          );
        }
      }
      await this.finishDeployment(action, deployment.machine, identity);
      operation.state = 'succeeded';
      operation.exitCode = code;
    } catch (error) {
      if (managed && !remoteSucceeded) await this.wireguard.disconnect(deployment.machine).catch(() => {});
      operation.state = 'failed';
      operation.error = secretOutput(this.outputSecrets)(error instanceof Error ? error.message : String(error), true);
      if (error?.code === 'REMOTE_PERMISSION_DENIED') operation.failureReason = 'permission-denied';
    } finally {
      try {
        await this.wireguard?.unstage(staging);
      } catch {
        operation.state = 'failed';
        operation.error = 'Could not remove private WireGuard staging; check the key volume permissions';
      }
      this.vaultPassword = undefined;
      this.sudoPassword = undefined;
      this.sshKeyPassword = undefined;
      this.outputSecrets.clear();
      this.child = null;
      operation.secretRequired = false;
      operation.secretKind = null;
      operation.finishedAt = new Date().toISOString();
    }
  }

  async readDeployedSystem(deployment) {
    // Anywhere generates the hardware configuration before building, so evaluate
    // only after deployment. The target may already be rebooting at this point.
    const { stdout } = await this.exec(
      'nix',
      [
        'eval',
        '--raw',
        `path:.#nixosConfigurations.${JSON.stringify(deployment.machine)}.config.system.build.toplevel.outPath`,
      ],
      { cwd: this.root }
    );
    const systemPath = stdout.trim();
    if (!/^\/nix\/store\/[a-z0-9]{32}-[^/\s]+$/.test(systemPath))
      throw new Error('Could not evaluate the deployed NixOS system store path');
    return systemPath;
  }

  async validateSudoPassword(deployment, operation, destination, identity) {
    const { host, port } = parseTarget(deployment.target);
    const options = [...(this.hostKeys?.sshOptions() || [])];
    if (this.key) options.push('-i', this.key, '-o', 'IdentitiesOnly=yes');
    this.validatingSudo = true;
    try {
      // Validate on the target before nixos-rebuild collects and caches its password.
      // sudo retries rejected vault credentials through the normal interactive prompt.
      const code = await this.execute(
        {
          command: 'ssh',
          args: ['-tt', '-p', port, ...options, host, "sudo -k -p '[sudo] password: ' -v"],
          env: process.env,
        },
        operation,
        destination,
        identity
      );
      if (code !== 0 || operation.secretRequired) throw new Error('Could not validate the remote sudo password');
      this.vaultPassword = this.sudoPassword ?? this.vaultPassword;
    } finally {
      this.validatingSudo = false;
      this.sudoPassword = undefined;
    }
  }

  async installWireGuardKey(deployment, settings, staging, operation) {
    const { host, port } = parseTarget(deployment.target);
    const options = [...(this.hostKeys?.sshOptions() || [])];
    if (this.key) options.push('-i', this.key, '-o', 'IdentitiesOnly=yes');
    const destination = { host: host.replace(/^.*@/, '').replace(/^\[|\]$/g, ''), port: Number(port) };
    const identity = { kind: 'deployment', action: 'rebuild', id: operation.id };
    const temporary = `.nixson-wireguard-${crypto.randomUUID()}`;
    const quote = (value) => `"${value}"`; // Validated key paths and generated filenames contain no shell expansions.
    const run = async (command, args) => {
      const code = await this.execute({ command, args, env: process.env }, operation, destination, identity);
      if (code !== 0) throw new Error(`WireGuard key installation exited with status ${code}`);
    };
    try {
      await run('scp', ['-P', port, ...options, path.join(staging, settings.privateKeyFile), `${host}:${temporary}`]);
      const sudo = deployment.sudo ? 'sudo ' : '';
      await run('ssh', [
        '-p',
        port,
        ...options,
        host,
        `${sudo}install -D -m 600 -- ${quote(temporary)} ${quote(settings.privateKeyFile)}`,
      ]);
    } finally {
      await run('ssh', ['-p', port, ...options, host, `rm -f -- ${quote(temporary)}`]);
    }
  }

  async probe(target, operation) {
    const { host, port } = parseTarget(target);
    const args = ['-p', port, ...(this.hostKeys?.sshOptions() || []), '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10'];
    if (this.key) args.push('-i', this.key, '-o', 'IdentitiesOnly=yes');
    args.push(host, 'true');
    const run = () => this.exec('ssh', args, { timeout: 20000 });
    try {
      await run();
    } catch (error) {
      if (
        this.hostKeys &&
        /host key verification failed|remote host identification has changed/i.test(error.stderr || '')
      ) {
        await this.hostKeys.pause(
          error,
          { host: host.replace(/^.*@/, ''), port: Number(port) },
          { kind: 'deployment', action: operation.action, id: operation.id }
        );
        await run();
      } else {
        throw new Error(
          'WireGuard management SSH is unreachable; check boot, endpoint, SSH credentials and tunnel settings'
        );
      }
    }
  }

  execute(spec, operation, destination, identity, retry = true) {
    return new Promise((resolve, reject) => {
      const child = this.spawnProcess(spec.command, spec.args, {
        cwd: this.root,
        env: spec.env,
        cols: 120,
        rows: 30,
      });
      this.child = child;
      let rawTail = '';
      let output = '';
      let permissionDenied = false;
      const redact = secretOutput(this.outputSecrets);
      child.onData((text) => {
        output += text;
        spec.onOutput?.(text);
        const safeText = redact(plainPtyOutput(text))
          .split('\n')
          .filter((line) => !/^debug\d*:/i.test(line.trim()))
          .join('\n');
        if (safeText) this.emit('log', { stream: 'stdout', text: safeText }, operation);
        rawTail = `${rawTail}${text}`.slice(-512);
        const tail = plainPtyOutput(rawTail).slice(-256);
        if (identity.action === 'anywhere' && !permissionDenied && PERMISSION_DENIED.test(tail)) {
          permissionDenied = true;
          child.kill('SIGTERM');
        }
        if (!operation.secretRequired && (SSH_KEY_PROMPT.test(tail) || PROMPT.test(tail))) {
          operation.secretRequired = true;
          operation.secretKind = SSH_KEY_PROMPT.test(tail)
            ? 'ssh-key'
            : identity.action === 'anywhere' && !SUDO_PROMPT.test(tail)
              ? 'luks'
              : 'sudo';
          if (operation.secretKind === 'ssh-key' && this.sshKeyPassword) {
            const password = this.sshKeyPassword;
            this.sshKeyPassword = undefined;
            this.submitSecret(operation.id, password);
            rawTail = '';
            return;
          }
          if (operation.secretKind === 'sudo' && this.vaultPassword) {
            const password = this.vaultPassword;
            this.vaultPassword = undefined;
            this.submitSecret(operation.id, password);
            rawTail = '';
            return;
          }
          this.emit('password-required', { kind: operation.secretKind }, operation);
        }
      });
      child.onExit(async ({ exitCode: code }) => {
        const remaining = redact('', true);
        if (remaining) this.emit('log', { stream: 'stdout', text: remaining }, operation);
        const plainOutput = plainPtyOutput(output);
        if (permissionDenied) {
          const error = Object.assign(new Error('Permission denied while connecting to the remote target'), {
            code: 'REMOTE_PERMISSION_DENIED',
          });
          return reject(error);
        }
        if (
          code === 0 ||
          !retry ||
          !this.hostKeys ||
          !/host key verification failed|remote host identification has changed/i.test(plainOutput)
        )
          return resolve(code);
        const error = Object.assign(new Error('SSH command failed'), { stderr: plainOutput });
        try {
          await this.hostKeys.pause(error, destination, identity);
          resolve(await this.execute(spec, operation, destination, identity, false));
        } catch (pauseError) {
          reject(pauseError);
        }
      });
    });
  }

  async finishDeployment(action, machine, operation) {
    const output = await this.repository.git(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
    const entries = parseStatus(output);
    if (!is_dirty(entries)) return;
    const canFinish = action === 'anywhere' ? can_anywhere : can_rebuild;
    if (!canFinish(entries)) throw new Error('Deployment changed unexpected repository files');
    const files = changedPaths(entries);
    await this.repository.git(['add', '-A', '--', ...files]);
    await this.repository.git([
      'commit',
      '-m',
      action === 'anywhere'
        ? `[${machine}] deployed with generated hardware stack`
        : action === 'check'
          ? `[${machine}] checked running system version`
          : `[${machine}] rebuilt system`,
      '--',
      ...files,
    ]);
    await this.repository.networkGit(['push', 'origin', 'HEAD:main'], {
      operation,
    });
  }

  emit(type, data, operation = this.operation) {
    if (!operation) return;
    const event = { id: operation.nextEventId++, type, data };
    operation.events.push(event);
    if (operation.events.length > MAX_EVENTS) operation.events.shift();
    for (const listener of operation.listeners) listener(event);
  }

  subscribe(id, after, listener) {
    const operation = this.operation;
    if (!operation || operation.id !== id) throw httpError(404, 'Operation not found');
    // Replay output, but restore interactive state from the current operation.
    // Historical prompts and statuses may already have been resolved.
    for (const event of operation.events) if (event.id > after && event.type === 'log') listener(event);
    const request = this.hostKeys?.publicRequest();
    if (request?.operation.kind === 'deployment' && request.operation.id === id)
      listener({ id: operation.nextEventId - 1, type: 'host-key-approval-required', data: request });
    listener({
      id: operation.nextEventId - 1,
      type: ['succeeded', 'failed'].includes(operation.state) ? 'complete' : 'status',
      data: this.publicOperation(),
    });
    operation.listeners.add(listener);
    return () => operation.listeners.delete(listener);
  }

  submitSecret(id, password) {
    if (
      !this.operation ||
      this.operation.id !== id ||
      this.operation.state !== 'running' ||
      !this.operation.secretRequired ||
      typeof password !== 'string' ||
      !password ||
      /[\0\r\n]/.test(password) ||
      Buffer.byteLength(password) > 1024
    )
      throw httpError(409, 'No password is currently required');
    if (this.validatingSudo && this.operation.secretKind === 'sudo') this.sudoPassword = password;
    this.operation.secretRequired = false;
    this.operation.secretKind = null;
    this.emit('status', this.publicOperation());
    this.outputSecrets.add(password);
    this.child.write(`${password}\n`);
  }
}

export async function readNixpkgsRevision(root) {
  const lock = JSON.parse(await fs.readFile(path.join(root, 'flake.lock'), 'utf8'));
  let reference = lock.nodes[lock.root].inputs.nixpkgs;
  const seen = new Set();
  while (Array.isArray(reference)) {
    const key = JSON.stringify(reference);
    if (seen.has(key)) throw new Error('Circular nixpkgs lock reference');
    seen.add(key);
    let node = lock.root;
    for (const input of reference) {
      node = lock.nodes[node].inputs[input];
      if (typeof node !== 'string') throw new Error('Unsupported nixpkgs lock reference');
    }
    reference = node;
  }
  const revision = lock.nodes[reference]?.locked?.rev;
  if (typeof revision !== 'string' || !revision) throw new Error('Missing locked nixpkgs revision');
  return revision;
}
