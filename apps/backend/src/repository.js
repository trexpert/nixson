import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { parseSshDestination, safeSshError } from './host-key.js';

const execFileAsync = promisify(execFile);
const DEPLOYMENT_FILE = 'inventory/deployment.json';

export const APPLY_ALLOWED_PATHS = ['inventory/', 'flake.lock', 'hosts/hardware/'];
export const ANYWHERE_ALLOWED_PATHS = [DEPLOYMENT_FILE, 'flake.lock', 'hosts/hardware/'];
export const REBUILD_ALLOWED_PATHS = [DEPLOYMENT_FILE, 'flake.lock', 'hosts/hardware/'];

// Keep deployment policies independent so either allowlist can be enforced later.
const ENFORCE_ANYWHERE_ALLOWED_PATHS = false;
const ENFORCE_REBUILD_ALLOWED_PATHS = false;

export class OperationCoordinator {
  operation = 'idle';
  inventoryReads = 0;
  inventoryWrites = 0;
  waiters = [];

  async withRepository(operation, callback) {
    if (this.operation !== 'idle' || this.inventoryReads > 0 || this.inventoryWrites > 0) {
      throw httpError(
        409,
        this.operation === 'deploying'
          ? 'Deployment in progress'
          : 'Another inventory or repository operation is in progress'
      );
    }
    this.operation = operation;
    try {
      return await callback();
    } finally {
      this.operation = 'idle';
      for (const resolve of this.waiters.splice(0)) resolve();
    }
  }

  async withInventoryWrite(callback) {
    if (this.inventoryWrites > 0) throw httpError(409, 'Another inventory write is in progress');
    if (this.operation !== 'idle') {
      throw httpError(
        409,
        this.operation === 'deploying' ? 'Deployment in progress' : 'A repository operation is in progress'
      );
    }
    this.inventoryWrites += 1;
    try {
      return await callback();
    } finally {
      this.inventoryWrites -= 1;
    }
  }

  async withInventoryRead(callback) {
    if (this.operation !== 'idle' && this.operation !== 'deploying') {
      throw httpError(409, 'A repository operation is in progress');
    }
    this.inventoryReads += 1;
    try {
      return await callback();
    } finally {
      this.inventoryReads -= 1;
    }
  }

  async waitForRepository() {
    if (this.operation === 'idle') return;
    await new Promise((resolve) => this.waiters.push(resolve));
  }
}

export class RepositoryManager {
  constructor({ repository, root, key, username, usermail, coordinator, hostKeys }) {
    this.repository = repository;
    this.root = root;
    this.inventoryRoot = path.join(root, 'inventory');
    this.key = key;
    this.username = username || 'nixson';
    this.usermail = usermail || 'nixson';
    this.coordinator = coordinator;
    this.hostKeys = hostKeys;
    this.lifecycle = 'initializing';
    this.lastSuccessfulUpdate = null;
    this.latestError = null;
    this.hostKeys?.on('required', (request) => {
      if (request.operation.kind === 'repository') this.lifecycle = 'waiting-for-host-key';
    });
    this.hostKeys?.on('resolved', (request, decision) => {
      if (request.operation.kind !== 'repository') return;
      if (decision === 'approved') {
        if (request.operation.action === 'initialize') this.lifecycle = 'initializing';
        return;
      }
      this.lifecycle = 'failed';
      this.latestError =
        decision === 'expired'
          ? 'Host-key approval expired; operation was not resumed'
          : decision === 'declined'
            ? 'Host key was declined; operation was not resumed'
            : 'Host-key approval failed; operation was not resumed';
    });
  }

  async initialize(action = 'initialize') {
    try {
      await this.coordinator.withRepository('initializing', async () => {
        const gitDirectory = path.join(this.root, '.git');
        if (!(await exists(gitDirectory))) {
          await fs.mkdir(path.dirname(this.root), { recursive: true });
          const entries = await fs.readdir(this.root).catch((error) => {
            if (error.code === 'ENOENT') return [];
            throw error;
          });
          if (entries.length > 0) throw new Error(`Repository directory ${this.root} is not empty`);
          await this.networkGit(['clone', '--branch', 'main', '--single-branch', this.repository, this.root], {
            cwd: path.dirname(this.root),
            operation: { kind: 'repository', action, id: null },
          });
        } else {
          const origin = await this.git(['remote', 'get-url', 'origin']);
          if (origin !== this.repository) throw new Error('Existing checkout origin does not match NIX_REPOSITORY');
          const dirty = await this.git(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
          const branch = await this.git(['branch', '--show-current']);
          if (branch !== 'main') {
            if (is_dirty(parseStatus(dirty))) throw new Error('Existing checkout is dirty and is not on main');
            const hasMain = await this.gitSucceeds(['show-ref', '--verify', '--quiet', 'refs/heads/main']);
            await this.git(hasMain ? ['checkout', 'main'] : ['checkout', '-b', 'main', '--track', 'origin/main']);
          }
        }
        await this.git(['config', 'user.name', this.username]);
        await this.git(['config', 'user.email', this.usermail]);
        await this.git(['branch', '--set-upstream-to=origin/main', 'main']);
        const requiredLayout = [
          this.inventoryRoot,
          path.join(this.inventoryRoot, 'machines'),
          path.join(this.inventoryRoot, 'templates'),
          path.join(this.inventoryRoot, 'pubkeys.json'),
        ];
        for (const requiredPath of requiredLayout) {
          if (!(await exists(requiredPath))) throw new Error('Repository must contain the inventory layout');
        }
      });
      this.lifecycle = 'ready';
      this.latestError = null;
    } catch (error) {
      this.lifecycle = this.hostKeys?.publicRequest() ? 'waiting-for-host-key' : 'failed';
      this.latestError = safeGitError(error);
      throw error;
    }
  }

  async status() {
    const operation = this.coordinator.operation;
    const automaticFlakeUpdates = await this.automaticFlakeUpdatesEnabled();
    if (this.lifecycle !== 'ready') {
      return {
        enabled: true,
        automaticFlakeUpdates,
        operation,
        state: this.lifecycle,
        branch: null,
        localCommit: null,
        remoteCommit: null,
        inventoryChanges: false,
        deploymentOnlyChanges: false,
        lastSuccessfulUpdate: this.lastSuccessfulUpdate,
        error: this.lifecycle === 'failed' ? this.latestError : null,
      };
    }
    try {
      const [branch, localCommit, remoteCommit, porcelain, counts] = await Promise.all([
        this.git(['branch', '--show-current']),
        this.git(['rev-parse', 'HEAD']),
        this.git(['rev-parse', '--verify', 'origin/main']).catch(() => ''),
        this.git(['status', '--porcelain=v1', '-z', '--untracked-files=all']),
        this.git(['rev-list', '--left-right', '--count', 'HEAD...origin/main']).catch(() => '0\t0'),
      ]);
      const [ahead, behind] = counts.split(/\s+/).map(Number);
      const entries = parseStatus(porcelain);
      const conflicted = entries.some((entry) => ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'].includes(entry.code));
      const inventoryChanges = entries.some((entry) => entry.paths.some((file) => isInventoryPath(file)));
      const deploymentOnlyChanges =
        entries.length > 0 && entries.every((entry) => entry.paths.every((file) => file === DEPLOYMENT_FILE));
      let state = 'clean';
      if (conflicted) state = 'conflicted';
      else if (ahead && behind) state = 'diverged';
      else if (is_dirty(entries)) state = 'dirty';
      else if (ahead) state = 'ahead';
      else if (behind) state = 'behind';
      else if (this.latestError) state = 'error';
      return {
        enabled: true,
        automaticFlakeUpdates,
        operation,
        state,
        branch,
        localCommit,
        remoteCommit: remoteCommit || null,
        inventoryChanges,
        deploymentOnlyChanges,
        lastSuccessfulUpdate: this.lastSuccessfulUpdate,
        error: this.latestError,
      };
    } catch (error) {
      return {
        enabled: true,
        automaticFlakeUpdates,
        operation,
        state: 'error',
        branch: null,
        localCommit: null,
        remoteCommit: null,
        inventoryChanges: false,
        deploymentOnlyChanges: false,
        lastSuccessfulUpdate: this.lastSuccessfulUpdate,
        error: safeGitError(error),
      };
    }
  }

  async automaticFlakeUpdatesEnabled() {
    try {
      const settings = JSON.parse(await fs.readFile(path.join(this.inventoryRoot, 'auto-update.json'), 'utf8'));
      if (typeof settings.enabled !== 'boolean') throw new Error('Invalid automatic flake update setting');
      return settings.enabled;
    } catch (error) {
      if (error.code === 'ENOENT') return true;
      throw error;
    }
  }

  async update() {
    if (this.lifecycle !== 'ready') await this.initialize('update');
    return this.run('updating', async () => {
      const porcelain = await this.git(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
      const hasRepositoryChanges = is_dirty(parseStatus(porcelain));
      if (hasRepositoryChanges)
        throw httpError(409, 'The repository has local changes; Apply or Reset before updating');
      await this.networkGit(['fetch', 'origin', 'main'], { operation: this.operationIdentity('update') });
      const [ahead, behind] = (await this.git(['rev-list', '--left-right', '--count', 'HEAD...origin/main']))
        .split(/\s+/)
        .map(Number);
      if (ahead && behind) throw httpError(409, 'Local main and origin/main have diverged; Reset is required');
      if (ahead) throw httpError(409, 'Local main has unpushed commits; Apply to retry the push or Reset');
      if (behind) await this.git(['merge', '--ff-only', 'origin/main']);
      this.lastSuccessfulUpdate = new Date().toISOString();
      return {};
    });
  }

  async apply(message) {
    if (typeof message !== 'string' || !message.trim()) throw httpError(400, 'A commit message is required');
    return this.run('applying', async () => {
      await this.networkGit(['fetch', 'origin', 'main'], { operation: this.operationIdentity('apply') });
      const porcelain = await this.git(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
      const entries = parseStatus(porcelain);
      const conflicts = entries.some((entry) => ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'].includes(entry.code));
      if (conflicts) throw httpError(409, 'The repository has conflicts; Reset is required');
      if (!can_apply(entries))
        throw httpError(409, 'Changes outside the Apply allowlist must be resolved before Apply');
      const [ahead, behind] = (await this.git(['rev-list', '--left-right', '--count', 'HEAD...origin/main']))
        .split(/\s+/)
        .map(Number);
      if (behind)
        throw httpError(
          409,
          ahead
            ? 'Local main and origin/main have diverged; Reset is required'
            : 'Local main is behind origin/main; Update first'
        );
      if (is_dirty(entries)) {
        const files = changedPaths(entries);
        await this.git(['add', '-A', '--', ...files]);
        await this.git(['commit', '-m', message.trim()]);
      } else if (!ahead) {
        throw httpError(409, 'There are no changes to apply');
      }
      const pushedCommit = await this.git(['rev-parse', 'HEAD']);
      await this.networkGit(['push', 'origin', 'HEAD:main'], { operation: this.operationIdentity('apply') });
      this.latestError = null;
      return { pushedCommit };
    });
  }

  installerJob = null;
  installerImage = null;

  startInstallerAction(action) {
    if (this.lifecycle !== 'ready') throw httpError(409, 'Repository is not ready');
    if (this.installerJob?.state === 'running' || this.coordinator.operation !== 'idle')
      throw httpError(409, 'Another repository operation is in progress');
    const job = { id: randomUUID(), action, state: 'running', error: null, output: '' };
    this.installerJob = job;
    this.run(action === 'upgrade' ? 'upgrading' : 'building-iso', async () => {
      if (action === 'upgrade') {
        const entries = parseStatus(await this.git(['status', '--porcelain=v1', '-z', '--untracked-files=all']));
        if (is_dirty(entries)) throw httpError(409, 'Apply or Reset local changes before upgrading');
        await this.networkGit(['fetch', 'origin', 'main'], {
          operation: this.operationIdentity('upgrade'),
        });
        const counts = await this.git(['rev-list', '--left-right', '--count', 'HEAD...origin/main']);
        if (counts.split(/\s+/).some(Number))
          throw httpError(409, 'Update, Apply or Reset to synchronize main before upgrading');
        await this.nix(['flake', 'update']);
        const changes = parseStatus(await this.git(['status', '--porcelain=v1', '-z', '--untracked-files=all']));
        if (is_dirty(changes)) {
          if (!can_apply(changes) || changes.some((entry) => entry.paths.some((file) => file !== 'flake.lock')))
            throw httpError(409, 'Upgrade changed files outside flake.lock');
          await this.git(['add', '--', 'flake.lock']);
          await this.git(['commit', '-m', 'Upgrade flake inputs']);
          await this.networkGit(['push', 'origin', 'HEAD:main'], {
            operation: this.operationIdentity('upgrade'),
          });
        }
      } else {
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-installer-'));
        try {
          const output = path.join(directory, 'result');
          await this.nix([
            'build',
            '.#nixosConfigurations.installer.config.system.build.isoImage',
            '--out-link',
            output,
          ]);
          const isoDirectory = path.join(output, 'iso');
          const files = (await fs.readdir(isoDirectory)).filter((file) => file.endsWith('.iso'));
          if (files.length !== 1) throw new Error('Installer build must produce exactly one ISO');
          const previous = this.installerImage;
          this.installerImage = {
            directory,
            file: path.join(isoDirectory, files[0]),
          };
          if (previous) await fs.rm(previous.directory, { recursive: true, force: true });
        } catch (error) {
          await fs.rm(directory, { recursive: true, force: true });
          throw error;
        }
      }
      return {};
    }).then(
      () => {
        this.appendInstallerOutput('Operation completed successfully.\n');
        job.state = 'succeeded';
      },
      (error) => {
        this.appendInstallerOutput(`${error.message}\n`);
        job.state = 'failed';
        job.error = error.message;
      }
    );
    return job;
  }

  async nix(args) {
    return this.installerCommand('nix', args, {
      cwd: this.root,
      maxBuffer: 16 * 1024 * 1024,
    });
  }

  appendInstallerOutput(text) {
    if (this.installerJob?.state !== 'running') return;
    let safe = text.replaceAll(this.repository, '[repository]');
    if (this.key) safe = safe.replaceAll(this.key, '[repository key]');
    // Retain a bounded tail so long builds cannot grow job responses indefinitely.
    this.installerJob.output = (this.installerJob.output + safe).slice(-128 * 1024);
  }

  installerCommand(command, args, options) {
    this.appendInstallerOutput(`$ ${command} ${args.join(' ')}\n`);
    const execution = execFileAsync(command, args, options);
    execution.child.stdout.on('data', (chunk) => this.appendInstallerOutput(chunk.toString()));
    execution.child.stderr.on('data', (chunk) => this.appendInstallerOutput(chunk.toString()));
    return execution;
  }

  async reset() {
    return this.run('resetting', async () => {
      await this.networkGit(['fetch', 'origin', 'main'], { operation: this.operationIdentity('reset') });
      await this.git(['checkout', 'main']);
      await this.git(['reset', '--hard', 'origin/main']);
      await this.git(['clean', '-fd', '--', 'inventory']);
      return {};
    });
  }

  async run(operation, callback) {
    try {
      const result = await this.coordinator.withRepository(operation, async () => {
        const lifecycle = this.lifecycle;
        try {
          return await callback();
        } catch (error) {
          // A failed operation does not invalidate an already initialized checkout.
          this.lifecycle = lifecycle;
          throw error;
        }
      });
      this.lifecycle = 'ready';
      this.latestError = null;
      return { ...(await this.status()), ...result };
    } catch (error) {
      this.latestError = safeGitError(error);
      throw error.status ? error : httpError(500, this.latestError);
    }
  }

  async git(args, options = {}) {
    return this.executeGit(args, options, false);
  }

  async networkGit(args, options = {}) {
    return this.executeGit(args, options, true);
  }

  operationIdentity(action) {
    return { kind: 'repository', action, id: null };
  }

  async executeGit(args, options, network) {
    const env = { ...process.env };
    const destination = network ? parseSshDestination(this.repository) : null;
    if (destination && this.hostKeys) {
      const ssh = ['ssh', ...this.hostKeys.sshOptions()];
      if (this.key) ssh.push('-i', this.key, '-o', 'IdentitiesOnly=yes');
      env.GIT_SSH_COMMAND = ssh.map(shellQuote).join(' ');
    }
    const execute = async () => {
      const executeCommand = ['fetch', 'add', 'commit', 'push'].includes(args[0])
        ? this.installerCommand.bind(this)
        : execFileAsync;
      const { stdout } = await executeCommand('git', args, {
        cwd: options.cwd || this.root,
        env,
        maxBuffer: 1024 * 1024,
      });
      return stdout.trim();
    };
    try {
      return await execute();
    } catch (error) {
      if (destination && this.hostKeys) {
        try {
          await this.hostKeys.pause(error, destination, options.operation || this.operationIdentity('update'));
          return await execute();
        } catch (hostKeyError) {
          error = hostKeyError;
        }
      }
      let message = safeSshError(error) || safeGitError(error);
      if (this.key) message = message.replaceAll(this.key, '[repository key]');
      message = message.replaceAll(this.repository, '[repository]');
      throw new Error(message);
    }
  }

  async gitSucceeds(args) {
    try {
      await this.git(args);
      return true;
    } catch {
      return false;
    }
  }
}

export function disabledStatus() {
  return {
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
  };
}

export function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

export function parseStatus(output) {
  if (!output) return [];
  const fields = output.split('\0');
  const entries = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (!field) continue;
    const code = field.slice(0, 2);
    const paths = [field.slice(2).replace(/^ /, '')];
    if (code.includes('R') || code.includes('C')) paths.push(fields[++index]);
    entries.push({ code, paths });
  }
  return entries;
}

export function is_dirty(entries) {
  return entries.length > 0;
}

export function can_apply(entries) {
  return pathsAllowed(entries, APPLY_ALLOWED_PATHS);
}

export function can_anywhere(entries) {
  return !ENFORCE_ANYWHERE_ALLOWED_PATHS || pathsAllowed(entries, ANYWHERE_ALLOWED_PATHS);
}

export function can_rebuild(entries) {
  return !ENFORCE_REBUILD_ALLOWED_PATHS || pathsAllowed(entries, REBUILD_ALLOWED_PATHS);
}

export function changedPaths(entries) {
  return [...new Set(entries.flatMap((entry) => entry.paths))];
}

function pathsAllowed(entries, allowedPaths) {
  return entries.every((entry) =>
    entry.paths.every((file) =>
      allowedPaths.some((allowed) =>
        allowed.endsWith('/') ? file.startsWith(allowed) && file.length > allowed.length : file === allowed
      )
    )
  );
}

function isInventoryPath(file) {
  return file === 'inventory' || file.startsWith('inventory/');
}

export function safeGitError(error) {
  const detail = String(error?.stderr || error?.message || 'Git operation failed')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');
  return detail?.replace(/https?:\/\/[^\s/@]+@/g, (match) => match.replace(/\/\/.*@/, '//')) || 'Git operation failed';
}

function shellQuote(value) {
  return `'${String(value).replaceAll("'", `'\\''`)}'`;
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}
