import http from 'node:http';
import { promises as fs } from 'node:fs';
import { createInstallerToken, sendInstaller, verifyInstallerToken } from './installer-download.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { disabledStatus, httpError, OperationCoordinator, RepositoryManager } from './repository.js';
import { DeploymentManager, readNixpkgsRevision, normalizeDeployment, validateDeployment } from './deployment.js';
import { HostKeyService } from './host-key.js';
import { listModules, sortModuleIds } from './modules.js';
import { hashPassword } from './password.js';
import { readVault, writeVault, validateSecrets, deploymentVaultCredentials } from './vault.js';
import { authenticate, oidcEnabled, OidcProviderError } from './auth.js';
import { validateRequestOrigin, publicError } from './http-security.js';
import { VaultWireGuardService } from './wireguard-vault.js';
import { WireGuardInventory } from './wireguard-inventory.js';
import { addClient } from './scripts/add-wireguard-client.js';
import { writeJsonAtomic } from './inventory-write.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NIX_REPOSITORY = process.env.NIX_REPOSITORY?.trim() || '';
const REPOSITORY_ROOT = path.resolve(process.env.REPOSITORY_ROOT || '/repo');
const ROOT = NIX_REPOSITORY
  ? path.join(REPOSITORY_ROOT, 'inventory')
  : path.resolve(process.env.INVENTORY_ROOT || path.join(__dirname, '../../../nix/inventory'));
const MODULES_DIR = path.join(path.dirname(ROOT), 'modules');
const MODULE_CATEGORIES = new Set(['hypervisor', 'disk-setup', 'net']);
const MACHINES_DIR = path.join(ROOT, 'machines');
const TEMPLATES_DIR = path.join(ROOT, 'templates');
const PUBKEYS_FILE = path.join(ROOT, 'pubkeys.json');
const VAULT_FILE = path.join(ROOT, 'vault.json');
const DEPLOYMENT_FILE = path.join(ROOT, 'deployment.json');
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const SSH_KNOWN_HOSTS_FILE = process.env.SSH_KNOWN_HOSTS_FILE || '/ssh-storage/known_hosts';
const coordinator = new OperationCoordinator();
const hostKeys = NIX_REPOSITORY ? new HostKeyService({ file: SSH_KNOWN_HOSTS_FILE }) : null;
const repository = NIX_REPOSITORY
  ? new RepositoryManager({
      repository: NIX_REPOSITORY,
      root: REPOSITORY_ROOT,
      key: process.env.NIX_REPOSITORY_KEY?.trim(),
      username: process.env.GIT_USERNAME?.trim(),
      usermail: process.env.GIT_USERMAIL?.trim(),
      coordinator,
      hostKeys,
    })
  : null;
const wireguard = repository
  ? new VaultWireGuardService({
      vaultFile: VAULT_FILE,
      storage: process.env.WIREGUARD_STORAGE_ROOT || '/wireguard-storage',
      repositoryRoot: REPOSITORY_ROOT,
      repositoryId: NIX_REPOSITORY,
    })
  : null;
async function storedDeployments() {
  const value = await readJson(DEPLOYMENT_FILE).catch((error) => {
    if (error.status === 404) return [];
    throw error;
  });
  return Array.isArray(value) ? value : [value];
}
const wireguardInventory = wireguard
  ? new WireGuardInventory({
      service: wireguard,
      readMachine: (name) => readJson(fileFor(MACHINES_DIR, name)),
      readTemplate: (name) => readJson(fileFor(TEMPLATES_DIR, name)),
      readDeployments: storedDeployments,
      writeMachine: (name, value) => writeJsonAtomic(fileFor(MACHINES_DIR, name), value),
      writeDeployments: (value) => writeJsonAtomic(DEPLOYMENT_FILE, value),
    })
  : null;
const deployments = repository
  ? new DeploymentManager({
      coordinator,
      repository,
      root: REPOSITORY_ROOT,
      key: process.env.NIX_DEPLOYMENT_KEY?.trim(),
      hostKeys,
      wireguard,
      wireguardInventory,
      saveDeployedSystem: async (deployment, deployedSystem) => {
        const entries = await storedDeployments();
        const entry = entries.find(
          (entry) => entry.machine === deployment.machine && entry.target === deployment.target
        );
        if (!entry) throw new Error('Deployment configuration no longer exists');
        entry.deployedSystem = deployedSystem;
        await writeJsonAtomic(DEPLOYMENT_FILE, entries);
      },
    })
  : null;
const jsonHeaders = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

function send(res, status, body) {
  res.writeHead(status, jsonHeaders);
  res.end(body === undefined ? '' : JSON.stringify(body, null, 2));
}

async function repositoryResponse(action, operationPromise) {
  let listener;
  const approval = new Promise((resolve) => {
    listener = (request) => {
      if (request.operation.kind === 'repository' && request.operation.action === action)
        resolve({ approval: request });
    };
    hostKeys.on('required', listener);
  });
  try {
    return await Promise.race([operationPromise.then((result) => ({ result })), approval]);
  } finally {
    hostKeys.off('required', listener);
  }
}

function safeName(name) {
  return typeof name === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) && !name.endsWith('.json');
}

function fileFor(dir, name) {
  if (!safeName(name)) throw Object.assign(new Error('Invalid name'), { status: 400 });
  return path.join(dir, `${name}.json`);
}

async function ensureLayout() {
  await fs.mkdir(MACHINES_DIR, { recursive: true });
  await fs.mkdir(TEMPLATES_DIR, { recursive: true });
  try {
    await fs.access(PUBKEYS_FILE);
  } catch {
    await writeJsonAtomic(PUBKEYS_FILE, {});
  }
}

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') throw Object.assign(new Error('Not found'), { status: 404 });
    if (err instanceof SyntaxError)
      throw Object.assign(new Error(`Invalid JSON in ${file}`), {
        status: 500,
      });
    throw err;
  }
}

async function listJson(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.endsWith('.json'))
    .map((e) => e.name.slice(0, -5))
    .sort();
}

async function listMachines() {
  const names = await listJson(MACHINES_DIR);
  return Promise.all(
    names.map(async (name) => ({
      ...(await readJson(fileFor(MACHINES_DIR, name))),
      name,
    }))
  );
}

async function listTemplates() {
  const names = await listJson(TEMPLATES_DIR);
  return Promise.all(
    names.map(async (name) => ({
      ...(await readJson(fileFor(TEMPLATES_DIR, name))),
      name,
    }))
  );
}

async function renameEntry(dir, currentName, nextName, value) {
  const currentFile = fileFor(dir, currentName);
  const nextFile = fileFor(dir, nextName);
  if (currentName === nextName) return writeJsonAtomic(currentFile, value);

  await fs.link(currentFile, nextFile).catch((err) => {
    if (err.code === 'EEXIST') {
      throw Object.assign(new Error('An entry with that name already exists'), {
        status: 409,
      });
    }
    if (err.code === 'ENOENT') throw Object.assign(new Error('Not found'), { status: 404 });
    throw err;
  });
  await fs.unlink(currentFile);
  await writeJsonAtomic(nextFile, value);
}

async function updateTemplateReferences(currentName, nextName) {
  const machines = await listMachines();
  await Promise.all(
    machines
      .filter((machine) => machine.template === currentName)
      .map(({ name, ...machine }) =>
        writeJsonAtomic(fileFor(MACHINES_DIR, name), {
          ...machine,
          template: nextName,
        })
      )
  );
}

async function readBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw Object.assign(new Error('Request body too large'), { status: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { status: 400 });
  }
}

function validateMachine(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Machine must be an object';
  if (typeof value.hostname !== 'string' || !value.hostname) return 'hostname is required';
  if (typeof value.template !== 'string' || !value.template) return 'template is required';
  const port = value?.['mod-openssh']?.port;
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535))
    return 'mod-openssh.port must be an integer between 1 and 65535';
  const allowed = value?.['mod-harden']?.allowedPorts;
  if (allowed !== undefined) {
    if (!Array.isArray(allowed)) return 'mod-harden.allowedPorts must be an array';
    for (const item of allowed) {
      if (
        !item ||
        !['tcp', 'udp'].includes(item.protocol) ||
        !Number.isInteger(item.port) ||
        item.port < 1 ||
        item.port > 65535
      ) {
        return 'Each allowed port requires protocol tcp|udp and port 1..65535';
      }
    }
  }
  return null;
}

function validateTemplate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Template must be an object';
  if (
    value.modules !== undefined &&
    (!Array.isArray(value.modules) || value.modules.some((x) => typeof x !== 'string'))
  )
    return 'modules must be a string array';
  if (
    value.packages !== undefined &&
    (!Array.isArray(value.packages) || value.packages.some((x) => typeof x !== 'string'))
  )
    return 'packages must be a string array';
  return null;
}

function normalizeTemplate(value) {
  return Array.isArray(value.modules) ? { ...value, modules: sortModuleIds(value.modules) } : value;
}

function validateDeployments(value) {
  if (!Array.isArray(value)) return 'Deployments must be an array';
  for (const deployment of value) {
    const error = validateDeployment(deployment);
    if (error) return error;
  }
  return null;
}

function parseRoute(url) {
  return new URL(url, `http://${HOST}:${PORT}`).pathname.split('/').filter(Boolean);
}

async function handle(req, res) {
  validateRequestOrigin(req);
  if (req.method === 'OPTIONS') return send(res, 204);

  const parts = parseRoute(req.url);
  if (parts[0] !== 'api') return send(res, 404, { error: 'Not found' });
  // Only this attachment route accepts a short-lived, file-specific grant.
  const installerDownload =
    req.method === 'GET' &&
    parts.length === 3 &&
    parts[1] === 'repository' &&
    parts[2] === 'installer.iso' &&
    repository?.installerImage &&
    verifyInstallerToken(
      new URL(req.url, `http://${HOST}:${PORT}`).searchParams.get('download'),
      repository.installerImage.file
    );
  if (!installerDownload) await authenticate(req);

  if (req.method === 'GET' && parts.length === 1) {
    return send(res, 200, { service: 'nixson', inventoryRoot: ROOT });
  }

  if (req.method === 'POST' && parts[1] === 'password-hash' && parts.length === 2) {
    const body = await readBody(req, 64 * 1024);
    if (
      typeof body?.password !== 'string' ||
      !body.password ||
      /[\0\r\n]/.test(body.password) ||
      Buffer.byteLength(body.password) > 1024
    )
      return send(res, 400, {
        error: 'password must contain between 1 and 1024 bytes',
      });
    return send(res, 200, {
      hashedPassword: await hashPassword(body.password),
    });
  }

  if (parts[1] === 'vault' && parts.length === 2 && req.method === 'GET') {
    const exists = await fs
      .stat(VAULT_FILE)
      .then(() => true)
      .catch((error) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      });
    return send(res, 200, { exists });
  }

  if (parts[1] === 'vault' && parts.length === 3 && req.method === 'POST' && parts[2] === 'password') {
    const body = await readBody(req);
    await coordinator.withInventoryWrite(async () => {
      const vault = await readVault(VAULT_FILE, body.password);
      await writeVault(VAULT_FILE, vault, body.newPassword);
    });
    return send(res, 200, {});
  }

  if (parts[1] === 'vault' && parts.length === 3 && req.method === 'POST' && parts[2] === 'save') {
    const body = await readBody(req);
    if (body.sshKey !== undefined) throw httpError(400, 'Use the globally configured SSH private key');
    const result = await coordinator.withInventoryWrite(async () => {
      let vault;
      try {
        vault = await readVault(VAULT_FILE, body.password);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        if (body.user !== undefined) throw httpError(400, 'Set up the repository vault first');
        vault = {};
      }
      let hashedPassword;
      if (body.user !== undefined) {
        if (!safeName(body.user) || !safeName(body.name) || !['machine', 'template'].includes(body.subject))
          throw httpError(400, 'Invalid vault user');
        await readJson(fileFor(body.subject === 'machine' ? MACHINES_DIR : TEMPLATES_DIR, body.name));
        if (
          typeof body.userPassword !== 'string' ||
          !body.userPassword ||
          /[\0\r\n]/.test(body.userPassword) ||
          Buffer.byteLength(body.userPassword) > 1024
        )
          throw httpError(400, 'User password must contain between 1 and 1024 bytes');
        hashedPassword = await hashPassword(body.userPassword);
        vault[`$${body.subject}/${body.name}/${body.user}`] = { wheelPassword: body.userPassword };
      } else {
        const secrets = { ...(vault.$repository || {}) };
        if (body.sshKeyPassword) secrets.sshKeyPassword = body.sshKeyPassword;
        vault.$repository = secrets;
      }
      validateSecrets(vault);
      await writeVault(VAULT_FILE, vault, body.password);
      return { hashedPassword };
    });
    return send(res, 200, result);
  }

  if (parts[1] === 'ssh' && parts[2] === 'host-key') {
    if (!hostKeys) throw httpError(409, 'Repository mode is disabled');
    if (req.method === 'GET' && parts.length === 3) return send(res, 200, hostKeys.publicRequest());
    const id = decodeURIComponent(parts[3] || '');
    if (req.method === 'POST' && parts[4] === 'approve' && parts.length === 5)
      return send(res, 202, { operation: await hostKeys.approve(id) });
    if (req.method === 'POST' && parts[4] === 'decline' && parts.length === 5) {
      hostKeys.decline(id);
      return send(res, 204);
    }
  }

  if (parts[1] === 'repository') {
    if (req.method === 'GET' && parts[2] === 'status' && parts.length === 3) {
      return send(res, 200, repository ? await repository.status() : disabledStatus());
    }
    if (parts.length === 3 && parts[2] === 'installer') {
      if (!repository) throw httpError(409, 'Repository mode is disabled');
      if (req.method === 'POST') {
        const body = await readBody(req);
        if (!['upgrade', 'iso'].includes(body?.action)) throw httpError(400, 'Invalid installer action');
        return send(res, 202, repository.startInstallerAction(body.action));
      }
      if (req.method === 'GET') return send(res, 200, repository.installerJob);
    }
    if (['GET', 'POST'].includes(req.method) && parts.length === 3 && parts[2] === 'installer.iso') {
      if (
        !repository?.installerImage ||
        repository.installerJob?.state !== 'succeeded' ||
        repository.installerJob.action !== 'iso'
      )
        throw httpError(409, 'Build an installer ISO first');
      if (req.method === 'POST') {
        return send(res, 200, {
          token: createInstallerToken(repository.installerImage.file),
        });
      }
      await sendInstaller(res, repository.installerImage.file);
      return;
    }
    if (req.method === 'POST' && parts.length === 3) {
      if (!repository) throw httpError(409, 'Repository mode is disabled');
      if (parts[2] === 'auto-update') {
        const body = await readBody(req);
        if (typeof body?.enabled !== 'boolean') throw httpError(400, 'Enabled must be a boolean');
        await coordinator.withInventoryWrite(() =>
          writeJsonAtomic(path.join(ROOT, 'auto-update.json'), { enabled: body.enabled })
        );
        return send(res, 200, await repository.status());
      }
      if (parts[2] === 'update') {
        const outcome = await repositoryResponse('update', repository.update());
        return outcome.approval
          ? send(res, 202, {
              hostKeyApprovalRequired: true,
              request: outcome.approval,
            })
          : send(res, 200, outcome.result);
      }
      if (parts[2] === 'apply') {
        const body = await readBody(req);
        const outcome = await repositoryResponse('apply', repository.apply(body?.message));
        return outcome.approval
          ? send(res, 202, {
              hostKeyApprovalRequired: true,
              request: outcome.approval,
            })
          : send(res, 200, outcome.result);
      }
      if (parts[2] === 'reset') {
        const body = await readBody(req);
        if (body?.confirm !== true) throw httpError(400, 'Reset confirmation is required');
        const outcome = await repositoryResponse('reset', repository.reset());
        return outcome.approval
          ? send(res, 202, {
              hostKeyApprovalRequired: true,
              request: outcome.approval,
            })
          : send(res, 200, outcome.result);
      }
    }
  }

  if (parts[1] === 'deployment' && parts[2] === 'operation') {
    if (req.method === 'GET' && parts.length === 3) return send(res, 200, deployments?.publicOperation() ?? null);
    const id = decodeURIComponent(parts[3] || '');
    if (req.method === 'GET' && parts[4] === 'events' && parts.length === 5) {
      if (!deployments) throw httpError(409, 'Repository mode is disabled');
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      const write = (event) => {
        res.write(`id: ${event.id}\n`);
        res.write(`event: ${event.type}\n`);
        res.write(`data: ${JSON.stringify(event.data)}\n\n`);
      };
      const unsubscribe = deployments.subscribe(id, Number(req.headers['last-event-id'] || 0), write);
      req.once('close', unsubscribe);
      return;
    }
    if (req.method === 'POST' && parts[4] === 'secret' && parts.length === 5) {
      if (!deployments) throw httpError(409, 'Repository mode is disabled');
      const body = await readBody(req, 64 * 1024);
      deployments.submitSecret(id, body?.password);
      return send(res, 204);
    }
  }

  if (
    req.method === 'POST' &&
    parts[1] === 'deployment' &&
    ['anywhere', 'rebuild', 'check'].includes(parts[2]) &&
    parts.length === 3
  ) {
    if (!repository || !deployments) throw httpError(409, 'Repository mode is disabled');
    const body = await readBody(req);
    if (
      !Array.isArray(body?.machines) ||
      !body.machines.length ||
      body.machines.some((machine) => typeof machine !== 'string') ||
      new Set(body.machines).size !== body.machines.length
    )
      throw httpError(400, 'Select distinct machines');
    const batch = await coordinator.withInventoryRead(async () => {
      const stored = await readJson(DEPLOYMENT_FILE);
      const targets = body.machines.map((machine) => {
        const selected = (Array.isArray(stored) ? stored : [stored]).find((entry) => entry.machine === machine);
        if (!selected) throw httpError(404, `Deployment not found: ${machine}`);
        const error = validateDeployment(selected);
        if (error) throw httpError(400, error);
        return normalizeDeployment(selected);
      });
      const vault = body.vaultPassword ? await readVault(VAULT_FILE, body.vaultPassword) : null;
      return Promise.all(
        targets.map(async (deployment) => {
          const config = vault ? await readJson(fileFor(MACHINES_DIR, deployment.machine)) : null;
          return {
            deployment,
            credentials: vault
              ? deploymentVaultCredentials(vault, deployment.machine, config.template, deployment.target.split('@')[0])
              : {},
          };
        })
      );
    });
    return send(res, 202, await deployments.start(parts[2], batch[0].deployment, {}, batch, body.vaultPassword));
  }

  if (
    req.method === 'POST' &&
    parts[1] === 'deployment' &&
    parts.length === 4 &&
    ['anywhere', 'rebuild'].includes(parts[3])
  ) {
    if (!repository || !deployments) throw httpError(409, 'Repository mode is disabled');
    if (coordinator.operation !== 'idle') throw httpError(409, 'Another operation is in progress');
    const machine = decodeURIComponent(parts[2]);
    const stored = await readJson(DEPLOYMENT_FILE).catch((error) => {
      if (error.status === 404) return [];
      throw error;
    });
    const selected = (Array.isArray(stored) ? stored : [stored]).find((entry) => entry.machine === machine);
    if (!selected) throw httpError(404, 'Deployment not found');
    const validationError = validateDeployment(selected);
    if (validationError) throw httpError(400, validationError);
    const body = await readBody(req);
    const credentials = body?.vaultPassword
      ? await coordinator.withInventoryRead(async () => {
          const vault = await readVault(VAULT_FILE, body.vaultPassword);
          const config = await readJson(fileFor(MACHINES_DIR, machine));
          const user = selected.target.split('@')[0];
          return deploymentVaultCredentials(vault, machine, config.template, user);
        })
      : {};
    return send(
      res,
      202,
      await deployments.start(parts[3], normalizeDeployment(selected), credentials, null, body?.vaultPassword)
    );
  }

  if (repository && repository.lifecycle !== 'ready') throw httpError(503, 'Repository is not ready');

  if (coordinator.operation !== 'deploying') await coordinator.waitForRepository();

  if (parts[1] === 'modules' && req.method === 'GET') {
    if (parts.length === 2) return send(res, 200, await listModules(MODULES_DIR));
    if (parts.length === 3 && MODULE_CATEGORIES.has(parts[2]))
      return send(res, 200, await listModules(path.join(MODULES_DIR, parts[2])));
  }

  if (parts[1] === 'wireguard' && parts.length >= 3) {
    if (!wireguardInventory) throw httpError(409, 'Repository mode is required');
    const name = decodeURIComponent(parts[2]);
    if (req.method === 'GET' && parts.length === 3)
      return send(res, 200, await coordinator.withInventoryRead(() => wireguardInventory.view(name)));
    if (
      req.method === 'POST' &&
      parts.length === 4 &&
      ['setup', 'forget', 'add', 'renew', 'revoke', 'remove'].includes(parts[3])
    ) {
      const body = await readBody(req);
      const result = await coordinator.withInventoryWrite(() =>
        wireguard.withUnlocked(body.vaultPassword, () =>
          parts[3] === 'setup'
            ? wireguardInventory.setup(name, body)
            : parts[3] === 'forget'
              ? wireguardInventory.forget(name)
              : parts[3] === 'add'
                ? addClient(wireguardInventory, name, body)
                : wireguardInventory.mutate(name, parts[3], body)
        )
      );
      return send(res, 200, result);
    }
  }

  if (parts[1] === 'machines') {
    if (req.method === 'GET' && parts.length === 2)
      return send(res, 200, await coordinator.withInventoryRead(listMachines));
    if (req.method === 'POST' && parts.length === 4 && parts[3] === 'rename') {
      const currentName = decodeURIComponent(parts[2]);
      const body = await readBody(req);
      const error = validateMachine(body?.value);
      if (error) return send(res, 400, { error });
      await coordinator.withInventoryWrite(async () => {
        if (
          currentName !== body?.name &&
          (await storedDeployments()).some((entry) => entry.machine === currentName && entry.wireguard)
        )
          throw httpError(400, 'Managed WireGuard machine names are bound to stored keys and cannot be renamed');
        await renameEntry(MACHINES_DIR, currentName, body?.name, body.value);
      });
      return send(res, 200, body.value);
    }
    if (parts.length === 3) {
      const machineName = decodeURIComponent(parts[2]);
      const file = fileFor(MACHINES_DIR, machineName);
      if (req.method === 'GET') return send(res, 200, await coordinator.withInventoryRead(() => readJson(file)));
      if (req.method === 'PUT') {
        const value = await readBody(req);
        const error = validateMachine(value);
        if (error) return send(res, 400, { error });
        await coordinator.withInventoryWrite(() => writeJsonAtomic(file, value));
        return send(res, 200, value);
      }
      if (req.method === 'DELETE') {
        await coordinator.withInventoryWrite(async () => {
          await wireguard?.disconnect(machineName);
          await fs.unlink(file).catch((err) => {
            if (err.code === 'ENOENT') throw Object.assign(new Error('Not found'), { status: 404 });
            throw err;
          });
        });
        return send(res, 204);
      }
    }
  }

  if (parts[1] === 'templates') {
    if (req.method === 'GET' && parts.length === 2)
      return send(res, 200, await coordinator.withInventoryRead(listTemplates));
    if (req.method === 'POST' && parts.length === 4 && parts[3] === 'rename') {
      const currentName = decodeURIComponent(parts[2]);
      const body = await readBody(req);
      const error = validateTemplate(body?.value);
      if (error) return send(res, 400, { error });
      const normalized = normalizeTemplate(body.value);
      await coordinator.withInventoryWrite(async () => {
        await renameEntry(TEMPLATES_DIR, currentName, body?.name, normalized);
        if (currentName !== body.name) await updateTemplateReferences(currentName, body.name);
      });
      return send(res, 200, normalized);
    }
    if (parts.length === 3) {
      const file = fileFor(TEMPLATES_DIR, decodeURIComponent(parts[2]));
      if (req.method === 'GET') return send(res, 200, await coordinator.withInventoryRead(() => readJson(file)));
      if (req.method === 'PUT') {
        const value = await readBody(req);
        const error = validateTemplate(value);
        if (error) return send(res, 400, { error });
        const normalized = normalizeTemplate(value);
        await coordinator.withInventoryWrite(() => writeJsonAtomic(file, normalized));
        return send(res, 200, normalized);
      }
      if (req.method === 'DELETE') {
        await coordinator.withInventoryWrite(() =>
          fs.unlink(file).catch((err) => {
            if (err.code === 'ENOENT') throw Object.assign(new Error('Not found'), { status: 404 });
            throw err;
          })
        );
        return send(res, 204);
      }
    }
  }

  if (parts[1] === 'pubkeys' && parts.length === 2) {
    if (req.method === 'GET') return send(res, 200, await coordinator.withInventoryRead(() => readJson(PUBKEYS_FILE)));
    if (req.method === 'PUT') {
      const value = await readBody(req);
      if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.values(value).some((v) => typeof v !== 'string')
      ) {
        return send(res, 400, {
          error: 'pubkeys must be an object of string values',
        });
      }
      await coordinator.withInventoryWrite(() => writeJsonAtomic(PUBKEYS_FILE, value));
      return send(res, 200, value);
    }
  }

  if (req.method === 'GET' && parts[1] === 'deployment' && parts[2] === 'revision' && parts.length === 3) {
    const revision = repository
      ? await coordinator.withInventoryRead(() => readNixpkgsRevision(REPOSITORY_ROOT))
      : null;
    return send(res, 200, { revision });
  }

  if (parts[1] === 'deployment' && parts.length === 2) {
    if (req.method === 'GET') {
      const value = await coordinator.withInventoryRead(() =>
        readJson(DEPLOYMENT_FILE).catch((error) => {
          if (error.status === 404) return [];
          throw error;
        })
      );
      return send(res, 200, (Array.isArray(value) ? value : [value]).map(normalizeDeployment));
    }
    if (req.method === 'PUT') {
      const body = await readBody(req);
      const value = Array.isArray(body) ? body : body?.deployments;
      const error = validateDeployments(value);
      if (error) return send(res, 400, { error });
      const saved = await coordinator.withInventoryWrite(async () => {
        const work = async () => {
          const previous = await storedDeployments();
          const normalized = await Promise.all(
            value.map(async (entry) => {
              const result = normalizeDeployment(entry);
              delete result.deployedSystem;
              const deployedSystem = previous.find(
                (old) => old.machine === entry.machine && old.target === entry.target
              )?.deployedSystem;
              if (deployedSystem) result.deployedSystem = deployedSystem;
              if (entry.customWireguard && !previous.some((old) => old.customWireguard === entry.customWireguard)) {
                if (!wireguard) throw httpError(409, 'WireGuard service is unavailable');
                result.customWireguard = await wireguard.saveCustom(entry.customWireguard);
              }
              delete result.wireguard;
              const existing = previous.find((old) => old.machine === entry.machine)?.wireguard;
              if (existing) result.wireguard = existing;
              return result;
            })
          );
          for (const entry of normalized) {
            if (entry.wireguard && normalized.filter((other) => other.machine === entry.machine).length !== 1)
              throw httpError(400, 'Managed WireGuard requires one deployment per machine');
          }
          if (wireguard)
            await wireguard.moveDeploymentTargets(previous, normalized, () =>
              writeJsonAtomic(DEPLOYMENT_FILE, normalized)
            );
          else await writeJsonAtomic(DEPLOYMENT_FILE, normalized);
          for (const entry of previous) {
            if (entry.customWireguard && !normalized.some((other) => other.customWireguard === entry.customWireguard))
              await wireguard?.removeCustom(entry.customWireguard);
            if (entry.wireguard && !normalized.some((other) => other.machine === entry.machine))
              await wireguard?.disconnect(entry.machine);
          }
          return normalized;
        };
        return body?.vaultPassword && wireguard ? wireguard.withUnlocked(body.vaultPassword, work) : work();
      });
      return send(res, 200, saved);
    }
  }

  if (req.method === 'POST' && parts[1] === 'random-port' && parts.length === 2) {
    const body = (await readBody(req)) || {};
    const min = Number.isInteger(body.min) ? body.min : 20000;
    const max = Number.isInteger(body.max) ? body.max : 60000;
    if (min < 1024 || max > 65535 || min >= max) return send(res, 400, { error: 'Invalid range' });
    return send(res, 200, { port: crypto.randomInt(min, max + 1) });
  }

  return send(res, 404, { error: 'Not found' });
}

if (!repository) await ensureLayout();
else await hostKeys.initialize();
http
  .createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(`API request failed (${Number.isInteger(err.status) ? err.status : 500})`);
      if (res.headersSent) return res.destroy();
      send(res, err.status || 500, {
        error: err instanceof OidcProviderError ? err.message : publicError(err),
      });
    });
  })
  .listen(PORT, HOST, () => {
    console.log(`Nixson API: http://${HOST}:${PORT}`);
    console.log(`inventory root: ${ROOT}`);
    console.log(`OIDC authentication: ${oidcEnabled ? 'enabled' : 'disabled'}`);
  });

if (repository) {
  const initializeAndUpdate = async () => {
    await repository.initialize();
    await repository.update();
    await coordinator.withRepository('updating', reconcileWireGuard);
  };
  setImmediate(() =>
    initializeAndUpdate().catch(() => console.error('Repository initialization failed; inspect repository status'))
  );
  const update = () => {
    if (coordinator.operation !== 'idle' || hostKeys.publicRequest()) return;
    repository
      .update()
      .then(() => coordinator.withRepository('updating', reconcileWireGuard))
      .catch(() => console.error('Repository update failed; inspect repository status'));
  };
  setInterval(update, 5 * 60 * 1000).unref();
  // Run the same upgrade operation as the UI at 03:00 UTC, retrying busy nights.
  let upgradedNight = null;
  setInterval(async () => {
    try {
      if (!(await repository.automaticFlakeUpdatesEnabled())) return;
      const now = new Date();
      const night = now.toISOString().slice(0, 10);
      if (
        now.getUTCHours() !== 3 ||
        upgradedNight === night ||
        repository.lifecycle !== 'ready' ||
        coordinator.operation !== 'idle' ||
        hostKeys.publicRequest()
      )
        return;
      repository.startInstallerAction('upgrade');
      upgradedNight = night;
    } catch {
      console.error('Nightly upgrade could not start; inspect repository status');
    }
  }, 60 * 1000).unref();
}

async function reconcileWireGuard() {
  const entries = await storedDeployments();
  const storedKeys = await fs.readdir(wireguard.storage).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  if (storedKeys.length || entries.some((entry) => entry.wireguard || entry.customWireguard))
    await wireguard.initialize();
  for (const machine of wireguard.tunnels.keys()) {
    if (
      !entries.some(
        (entry) =>
          (entry.machine === machine && entry.wireguard) ||
          (entry.customWireguard && machine === `custom:${entry.customWireguard}`)
      )
    )
      await wireguard.disconnect(machine);
  }
  // Private keys stay locked until the next authenticated deployment.
}
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, async () => {
    deployments?.child?.kill('SIGTERM');
    await wireguard?.close();
    process.exit(0);
  });
}
