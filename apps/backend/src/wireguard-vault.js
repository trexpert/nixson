import { promises as fs } from 'node:fs';
import path from 'node:path';
import { WireGuardService, digest } from './wireguard.js';
import { readVault, writeVault, validateWireGuardFiles } from './vault.js';
import { httpError } from './repository.js';

// The old key volume is migration input and temporary runtime storage only.
// Passwords and decrypted files live for one operation, including an entire batch.
export class VaultWireGuardService extends WireGuardService {
  constructor(options) {
    super(options);
    this.legacyStorage = this.storage;
    this.vaultFile = options.vaultFile;
    this.vaultEntry = `$wireguard/${digest(options.repositoryId)}`;
    this.unlocked = false;
  }

  requireUnlock() {
    if (!this.unlocked) throw httpError(400, 'Unlock the vault for this WireGuard operation');
  }

  async snapshot(root) {
    const files = {};
    for (const directory of (await fs.readdir(root)).sort()) {
      if (!/^[a-f0-9]{64}$/.test(directory)) continue;
      const dir = path.join(root, directory);
      await this.privateDirectory(dir);
      for (const name of (await fs.readdir(dir)).sort()) {
        if (name.endsWith('.tmp')) continue;
        files[`${directory}/${name}`] = await this.readPrivate(path.join(dir, name));
      }
    }
    validateWireGuardFiles(files);
    return files;
  }

  async withUnlocked(password, work) {
    if (this.active) throw httpError(409, 'Another WireGuard operation is in progress');
    this.active = true;
    try {
      return await this.unlock(password, work);
    } finally {
      this.active = false;
    }
  }

  async unlock(password, work) {
    // Decrypt before touching the old volume: a wrong password changes nothing.
    const vault = await readVault(this.vaultFile, password);
    const stored = vault[this.vaultEntry]?.files || '{}';
    const files = JSON.parse(stored);
    validateWireGuardFiles(files);
    await this.privateDirectory(this.legacyStorage);
    const legacy = await this.snapshot(this.legacyStorage);
    for (const [file, content] of Object.entries(legacy)) {
      if (files[file] !== undefined && files[file] !== content)
        throw httpError(409, 'WireGuard volume conflicts with the vault; restore matching state before retrying');
      files[file] = content;
    }
    // Encrypt legacy data before deleting any original files.
    if (Object.keys(legacy).length) {
      vault[this.vaultEntry] = { files: JSON.stringify(files) };
      await writeVault(this.vaultFile, vault, password);
      for (const directory of new Set(Object.keys(legacy).map((file) => file.split('/')[0])))
        await fs.rm(path.join(this.legacyStorage, directory), { recursive: true });
    }
    const runtime = await fs.mkdtemp(path.join(this.legacyStorage, 'unlock-'));
    this.storage = runtime;
    let previous = JSON.stringify(files);
    this.persist = async () => {
      const next = JSON.stringify(await this.snapshot(runtime));
      if (next === previous) return;
      vault[this.vaultEntry] = { files: next };
      await writeVault(this.vaultFile, vault, password);
      previous = next;
    };
    try {
      for (const [file, content] of Object.entries(files)) {
        const target = path.join(runtime, file);
        await this.privateDirectory(path.dirname(target));
        await fs.writeFile(target, content, { mode: 0o600, flag: 'wx' });
      }
      this.unlocked = true;
      try {
        return await work();
      } finally {
        await this.persist();
      }
    } finally {
      this.unlocked = false;
      this.persist = undefined;
      this.storage = this.legacyStorage;
      await fs.rm(runtime, { recursive: true, force: true });
    }
  }

  async initialize() {
    await this.privateDirectory(this.legacyStorage);
    for (const entry of await fs.readdir(this.legacyStorage)) {
      const stale = path.join(this.legacyStorage, entry);
      if (/^unlock-[a-zA-Z0-9]+$/.test(entry) && stale !== this.storage)
        await fs.rm(stale, { recursive: true, force: true });
    }
    return super.initialize();
  }

  async identities(...args) {
    this.requireUnlock();
    const keys = await super.identities(...args);
    // Save new identities before public inventory references them.
    await this.persist();
    return keys;
  }

  async generate(...args) {
    this.requireUnlock();
    return super.generate(...args);
  }

  async installed(...args) {
    return this.unlocked ? super.installed(...args) : null;
  }

  async markInstalled(...args) {
    this.requireUnlock();
    await super.markInstalled(...args);
    await this.persist();
  }

  async saveCustom(...args) {
    this.requireUnlock();
    const id = await super.saveCustom(...args);
    await this.persist();
    return id;
  }

  async connectCustom(...args) {
    this.requireUnlock();
    return super.connectCustom(...args);
  }

  async forget(...args) {
    this.requireUnlock();
    await super.forget(...args);
    await this.persist();
  }

  async removeCustom(...args) {
    this.requireUnlock();
    await super.removeCustom(...args);
    await this.persist();
  }

  async moveDeploymentTargets(previous, next, save) {
    if (!this.unlocked) {
      if ([...previous, ...next].some((entry) => entry.wireguard || entry.customWireguard)) this.requireUnlock();
      return save();
    }
    return super.moveDeploymentTargets(previous, next, async () => {
      await this.persist();
      return save();
    });
  }
}
