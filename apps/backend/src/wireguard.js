import crypto from 'node:crypto';
import { promises as fs, constants } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { httpError } from './repository.js';
import { parseCustomWireGuard } from './custom-wireguard.js';

const execute = promisify(execFile);
const keyPattern = /^[A-Za-z0-9+/]{43}=$/;
const recovery = () => new Error('WireGuard identity is missing or changed. Restore WireGuard keys from backup.');
export const digest = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function keypair() {
  const pair = crypto.generateKeyPairSync('x25519');
  return {
    privateKey: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('base64'),
    publicKey: pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'),
  };
}

function publicKey(privateKey) {
  if (!keyPattern.test(privateKey)) throw recovery();
  const key = crypto.createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), Buffer.from(privateKey, 'base64')]),
    format: 'der',
    type: 'pkcs8',
  });
  return crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
}

export function subnet(ip) {
  return `${ip.split('.').slice(0, 3).join('.')}.0/24`;
}

function configFilename(endpoint) {
  const name = endpoint.replace(/[.:]/g, '-');
  if (!isIP(endpoint) || !/^[a-z0-9_-]{1,15}$/.test(name))
    throw httpError(400, 'Deployment IP must produce a WireGuard name of at most 15 characters');
  return `${name}.conf`;
}

function usable(ip) {
  if (typeof ip !== 'string' || isIP(ip) !== 4) return false;
  const octets = ip.split('.').map(Number);
  return octets[0] > 0 && octets[0] !== 127 && octets[0] < 224 && octets[3] > 0 && octets[3] < 255;
}

export function validateSettings(settings) {
  const { serverIPv4, managementIPv4, endpoint, port, sshUser, sshPort, privateKeyFile, peers } = settings;
  if (typeof settings.interface !== 'string' || !/^[a-zA-Z0-9_.-]{1,15}$/.test(settings.interface))
    throw httpError(400, 'Invalid WireGuard interface name');
  if (!usable(serverIPv4) || !usable(managementIPv4) || subnet(serverIPv4) !== subnet(managementIPv4))
    throw httpError(400, 'Server and management addresses must be usable IPv4 addresses in the same /24');
  const hostname =
    typeof endpoint === 'string' &&
    endpoint.length <= 253 &&
    endpoint.split('.').every((label) => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label));
  if (typeof endpoint !== 'string' || !(isIP(endpoint) || hostname))
    throw httpError(400, 'Invalid public WireGuard endpoint');
  if (![port, sshPort].every((n) => Number.isInteger(n) && n > 0 && n <= 65535))
    throw httpError(400, 'Ports must be integers between 1 and 65535');
  if (typeof sshUser !== 'string' || !/^[a-z_][a-z0-9_-]*[$]?$/i.test(sshUser))
    throw httpError(400, 'Invalid installed SSH user');
  if (
    typeof privateKeyFile !== 'string' ||
    !/^\/var\/lib\/[a-zA-Z0-9_-]+\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/.test(privateKeyFile) ||
    privateKeyFile.split('/').some((p) => p === '.' || p === '..')
  )
    throw httpError(400, 'Private key path must be inside a dedicated directory under /var/lib');
  const addresses = new Set([serverIPv4]);
  const keys = new Set();
  if (!Array.isArray(peers)) throw httpError(400, 'WireGuard peers must be a list');
  for (const peer of peers) {
    if (!peer || typeof peer !== 'object' || Array.isArray(peer))
      throw httpError(400, 'Each WireGuard peer must be an object');
    if (!usable(peer.ip) || subnet(peer.ip) !== subnet(serverIPv4) || addresses.has(peer.ip))
      throw httpError(400, 'Peer addresses must be unique usable addresses in the server /24');
    if (!keyPattern.test(peer.pubkey) || keys.has(peer.pubkey))
      throw httpError(400, 'Peer public keys must be valid and unique');
    addresses.add(peer.ip);
    keys.add(peer.pubkey);
  }
  if (serverIPv4 === managementIPv4) throw httpError(400, 'Management and server addresses must differ');
}

export function clientConfig(settings, pair, ip) {
  const endpoint = isIP(settings.endpoint) === 6 ? `[${settings.endpoint}]` : settings.endpoint;
  return [
    '[Interface]',
    `PrivateKey = ${pair.privateKey}`,
    `Address = ${ip}/32`,
    '',
    '[Peer]',
    `PublicKey = ${settings.serverPublicKey}`,
    `Endpoint = ${endpoint}:${settings.port}`,
    `AllowedIPs = ${subnet(settings.serverIPv4)}`,
    'PersistentKeepalive = 25',
    '',
  ].join('\n');
}

// No command containing key material runs through the deployment PTY or event log.
export class WireGuardService {
  constructor({ storage, repositoryRoot, repositoryId, exec = execute }) {
    this.storage = path.resolve(storage);
    const root = path.resolve(repositoryRoot);
    if (this.storage === root || this.storage.startsWith(`${root}/`))
      throw new Error('WireGuard storage must be outside the repository');
    this.repositoryId = repositoryId;
    this.owner = `nixson:${digest(repositoryId).slice(0, 12)}:`;
    this.initialized = false;
    this.exec = exec;
    this.tunnels = new Map();
    this.staging = new Set();
    this.pending = new Map();
  }

  id(machine) {
    return digest([this.repositoryId, machine]);
  }

  directory(machine) {
    return path.join(this.storage, this.id(machine));
  }

  async privateDirectory(dir) {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    // Reject symlinks in the complete path, including a substituted volume root.
    let current = path.parse(dir).root;
    for (const component of dir.slice(current.length).split('/').filter(Boolean)) {
      current = path.join(current, component);
      const stat = await fs.lstat(current);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe WireGuard storage directory');
    }
    await fs.chmod(dir, 0o700);
  }

  async readPrivate(file) {
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw recovery();
      await handle.chmod(0o600);
      return await handle.readFile('utf8');
    } finally {
      await handle.close();
    }
  }

  async identities(machine, expected) {
    if (this.pending.has(machine)) return this.pending.get(machine).then(() => this.identities(machine, expected));
    const work = this.loadIdentities(machine, expected);
    this.pending.set(machine, work);
    try {
      return await work;
    } finally {
      this.pending.delete(machine);
    }
  }

  async generate(machine, settings) {
    if (!isIP(settings.endpoint)) throw httpError(400, 'WireGuard deployment target must be an IP address');
    configFilename(settings.endpoint);
    const dir = this.directory(machine);
    await this.privateDirectory(dir);
    await this.command('bash', [
      fileURLToPath(new URL('./scripts/setup-wireguard.sh', import.meta.url)),
      dir,
      settings.endpoint,
      settings.serverIPv4,
      String(settings.port),
    ]);
    return this.identities(machine, { endpoint: settings.endpoint });
  }

  async moveDeploymentTargets(previous, next, save) {
    const undo = [];
    try {
      for (const entry of next) {
        const old = previous.find((item) => item.machine === entry.machine);
        const address = (target) => /^([^@]+)@(\[[^\]]+\]|[^:]+):[0-9]+$/.exec(target)?.[2].replace(/^\[|\]$/g, '');
        const from = address(old?.target);
        const to = address(entry.target);
        if (!old) continue;
        if (old.target !== entry.target) {
          const match = /^([^@]+)@(?:\[[^\]]+\]|[^:]+):([0-9]+)$/.exec(entry.target);
          const connection = { sshUser: match[1], sshPort: Number(match[2]) };
          const installed = await this.installed(entry.machine);
          if (installed) {
            await this.markInstalled(entry.machine, { ...installed, ...connection });
            undo.push(() => this.markInstalled(entry.machine, installed));
          }
          if (entry.wireguard) entry.wireguard = { ...entry.wireguard, ...connection };
        }
        if (from === to) continue;
        if (!isIP(to || '')) {
          if (old.wireguard) throw httpError(400, 'WireGuard deployment target must be an IP address');
          continue;
        }
        // Check every machine directory, including orphaned files and symlinks.
        for (const directory of await fs.readdir(this.storage).catch((error) => {
          if (error.code === 'ENOENT') return [];
          throw error;
        })) {
          if (!/^[a-f0-9]{64}$/.test(directory)) continue;
          const candidate = path.join(this.storage, directory);
          await this.privateDirectory(candidate);
          const files = await fs.readdir(candidate);
          if (
            files.some(
              (file) =>
                file.startsWith(`${to}_host.`) || file.startsWith(`${to}_nixson.`) || file === configFilename(to)
            )
          )
            throw httpError(409, 'The new deployment IP already has WireGuard keys');
        }
        if (!isIP(from || '')) continue;
        const dir = this.directory(entry.machine);
        const files = await fs.readdir(dir).catch((error) => {
          if (error.code === 'ENOENT') return [];
          throw error;
        });
        await this.disconnect(entry.machine);
        for (const suffix of ['host.key', 'host.pub', 'nixson.key', 'nixson.pub', 'conf']) {
          const sourceName = suffix === 'conf' ? configFilename(from) : `${from}_${suffix}`;
          const destinationName = suffix === 'conf' ? configFilename(to) : `${to}_${suffix}`;
          if (!files.includes(sourceName)) continue;
          const source = path.join(dir, sourceName);
          const destination = path.join(dir, destinationName);
          const content = await this.readPrivate(source);
          const updated =
            suffix === 'conf'
              ? content.replace(
                  /^Endpoint = .*:([0-9]+)$/m,
                  (_, port) => `Endpoint = ${isIP(to) === 6 ? `[${to}]` : to}:${port}`
                )
              : content;
          await fs.writeFile(destination, updated, { mode: 0o600, flag: 'wx' });
          undo.push(() => fs.rm(destination, { force: true }));
          await fs.unlink(source);
          undo.push(() => fs.writeFile(source, content, { mode: 0o600, flag: 'wx' }));
        }
        const installed = await this.installed(entry.machine);
        if (installed) {
          await this.markInstalled(entry.machine, { ...installed, endpoint: to });
          undo.push(() => this.markInstalled(entry.machine, installed));
        }
        if (entry.wireguard) entry.wireguard = { ...entry.wireguard, endpoint: to };
      }
      return await save();
    } catch (error) {
      for (const restore of undo.reverse()) await restore();
      throw error;
    }
  }

  async loadIdentities(machine, expected) {
    await this.privateDirectory(this.storage);
    const dir = this.directory(machine);
    await this.privateDirectory(dir);
    // Setup stores identity.json; Anywhere stores endpoint-named key files.
    const legacyIdentity = await fs.lstat(path.join(dir, 'identity.json')).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    const endpointIdentity =
      expected?.endpoint && isIP(expected.endpoint)
        ? await fs.lstat(path.join(dir, `${expected.endpoint}_host.key`)).catch((error) => {
            if (error.code === 'ENOENT') return null;
            throw error;
          })
        : null;
    if (expected?.endpoint && isIP(expected.endpoint) && (endpointIdentity || !legacyIdentity)) {
      const value = {};
      for (const [kind, role] of [
        ['server', 'host'],
        ['management', 'nixson'],
      ]) {
        const base = path.join(dir, `${expected.endpoint}_${role}`);
        const privateKey = (await this.readPrivate(`${base}.key`)).trim();
        const pub = (await this.readPrivate(`${base}.pub`)).trim();
        if (publicKey(privateKey) !== pub || (expected[`${kind}PublicKey`] && expected[`${kind}PublicKey`] !== pub))
          throw recovery();
        value[kind] = { privateKey, publicKey: pub };
      }
      return value;
    }
    const file = path.join(dir, 'identity.json');
    let value;
    try {
      value = JSON.parse(await this.readPrivate(file));
    } catch (error) {
      if (error.code !== 'ENOENT') throw recovery();
      if (expected || (await this.installed(machine))) throw recovery();
      value = { server: keypair(), management: keypair() };
      const temp = path.join(dir, `identity-${crypto.randomUUID()}.tmp`);
      try {
        await fs.writeFile(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
        await fs.link(temp, file).catch((e) => {
          if (e.code !== 'EEXIST') throw e;
        });
      } finally {
        await fs.rm(temp, { force: true });
      }
      value = JSON.parse(await this.readPrivate(file));
    }
    for (const kind of ['server', 'management']) {
      if (!value[kind] || publicKey(value[kind].privateKey) !== value[kind].publicKey) throw recovery();
      if (expected && expected[`${kind}PublicKey`] !== value[kind].publicKey) throw recovery();
    }
    return value;
  }

  async forget(machine) {
    await this.disconnect(machine);
    await fs.rm(this.directory(machine), { recursive: true, force: true });
  }

  async installed(machine) {
    try {
      return JSON.parse(await this.readPrivate(path.join(this.directory(machine), 'installed.json')));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw new Error('Cannot read installed WireGuard state; restore the key volume');
    }
  }

  async markInstalled(machine, settings) {
    const dir = this.directory(machine);
    await this.privateDirectory(dir);
    const temp = path.join(dir, `${crypto.randomUUID()}.tmp`);
    try {
      await fs.writeFile(temp, JSON.stringify(settings), { mode: 0o600, flag: 'wx' });
      await fs.rename(temp, path.join(dir, 'installed.json'));
    } finally {
      await fs.rm(temp, { force: true });
    }
  }

  async stage(machine, settings) {
    validateSettings(settings);
    const keys = await this.identities(machine, settings);
    const root = await fs.mkdtemp(path.join(this.storage, 'stage-'));
    this.staging.add(root);
    try {
      const file = path.join(root, settings.privateKeyFile);
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      // Preserve standard system-parent permissions when Anywhere copies the tree.
      // The private staging root still prevents local traversal into these parents.
      await fs.chmod(path.join(root, 'var'), 0o755);
      await fs.chmod(path.join(root, 'var/lib'), 0o755);
      await fs.writeFile(file, `${keys.server.privateKey}\n`, { mode: 0o600, flag: 'wx' });
      return root;
    } catch (error) {
      await this.unstage(root);
      throw error;
    }
  }

  async unstage(root) {
    if (!root) return;
    await fs.rm(root, { recursive: true, force: true });
    this.staging.delete(root);
  }

  async command(command, args) {
    try {
      return (await this.exec(command, args, { timeout: 15000 })).stdout;
    } catch {
      throw new Error(
        `WireGuard ${command} command failed; check runtime tools, NET_ADMIN, endpoint and route conflicts`
      );
    }
  }

  async saveCustom(config) {
    parseCustomWireGuard(config);
    const id = crypto.randomUUID();
    const dir = this.directory(`custom:${id}`);
    await this.privateDirectory(dir);
    await fs.writeFile(path.join(dir, 'custom.conf'), config, { mode: 0o600, flag: 'wx' });
    return id;
  }

  async removeCustom(id) {
    const machine = `custom:${id}`;
    await this.disconnect(machine);
    await fs.rm(path.join(this.directory(machine), 'custom.conf'), { force: true });
  }

  async connectCustom(id) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid custom WireGuard reference');
    await this.initialize();
    const machine = `custom:${id}`;
    const dir = this.directory(machine);
    const settings = parseCustomWireGuard(await this.readPrivate(path.join(dir, 'custom.conf')));
    const name = `nx${this.id(machine).slice(0, 12)}`;
    const alias = `${this.owner}${this.id(machine)}`;
    const links = JSON.parse(await this.command('ip', ['-j', '-details', 'address', 'show']));
    const existing = links.find((link) => link.ifname === name);
    if (existing) {
      if (existing.ifalias !== alias) throw new Error('WireGuard interface belongs to another application');
      this.tunnels.set(machine, name);
      return;
    }
    await this.command('ip', ['link', 'add', 'dev', name, 'type', 'wireguard']);
    this.tunnels.set(machine, name);
    const privateFile = path.join(dir, `tunnel-${crypto.randomUUID()}.tmp`);
    const pskFile = path.join(dir, `tunnel-${crypto.randomUUID()}.tmp`);
    try {
      await this.command('ip', ['link', 'set', 'dev', name, 'alias', alias]);
      await fs.writeFile(privateFile, `${settings.privateKey}\n`, { mode: 0o600, flag: 'wx' });
      const args = [
        'set',
        name,
        'private-key',
        privateFile,
        'peer',
        settings.publicKey,
        'endpoint',
        settings.endpoint,
        'allowed-ips',
        settings.routes.join(','),
        'persistent-keepalive',
        settings.keepalive,
      ];
      if (settings.presharedKey) {
        await fs.writeFile(pskFile, `${settings.presharedKey}\n`, { mode: 0o600, flag: 'wx' });
        args.push('preshared-key', pskFile);
      }
      await this.command('wg', args);
      for (const address of settings.addresses)
        await this.command('ip', ['address', 'add', address, 'dev', name, 'noprefixroute']);
      if (settings.mtu) await this.command('ip', ['link', 'set', 'dev', name, 'mtu', settings.mtu]);
      await this.command('ip', ['link', 'set', 'dev', name, 'up']);
      for (const route of settings.routes)
        await this.command('ip', [isIP(route.split('/')[0]) === 6 ? '-6' : '-4', 'route', 'add', route, 'dev', name]);
    } catch (error) {
      await this.disconnect(machine).catch(() => {});
      throw error;
    } finally {
      await fs.rm(privateFile, { force: true });
      await fs.rm(pskFile, { force: true });
    }
  }

  async disconnect(machine) {
    const name = this.tunnels.get(machine);
    if (!name) return;
    await this.command('ip', ['link', 'delete', 'dev', name]);
    this.tunnels.delete(machine);
  }

  async checkNetwork(machine, settings) {
    const name = `nx${this.id(machine).slice(0, 12)}`;
    const alias = `${this.owner}${this.id(machine)}`;
    // Interface ownership aliases are only included in detailed address output.
    const links = JSON.parse(await this.command('ip', ['-j', '-details', 'address', 'show']));
    const existing = links.find((link) => link.ifname === name);
    if (existing && existing.ifalias !== alias) throw new Error('WireGuard interface belongs to another application');
    for (const link of links.filter((link) => link.ifname !== name)) {
      if (
        (link.addr_info || []).some(
          (address) => address.family === 'inet' && subnet(address.local) === subnet(settings.serverIPv4)
        )
      )
        throw new Error('WireGuard subnet conflicts with another interface');
    }
    const routes = JSON.parse(await this.command('ip', ['-j', 'route', 'show', 'table', 'all']));
    const value = (ip) => ip.split('.').reduce((n, part) => ((n << 8) | Number(part)) >>> 0, 0);
    const overlaps = (cidr) => {
      const [ip, bits = '32'] = cidr.split('/');
      if (isIP(ip) !== 4) return false;
      const prefix = Math.min(Number(bits), 24);
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      return (value(ip) & mask) === (value(settings.serverIPv4) & mask);
    };
    if (
      routes.some(
        (route) =>
          !(existing && route.dev === name) &&
          route.dst &&
          route.dst !== 'default' &&
          route.dst !== '0.0.0.0/0' &&
          overlaps(route.dst)
      )
    )
      throw new Error('WireGuard subnet conflicts with an existing route');
    return { name, alias, existing };
  }

  async connect(machine, settings) {
    validateSettings(settings);
    const keys = await this.identities(machine, settings);
    const { name, alias, existing } = await this.checkNetwork(machine, settings);
    if (existing) {
      this.tunnels.set(machine, name);
      await this.disconnect(machine);
    }
    await this.command('ip', ['link', 'add', 'dev', name, 'type', 'wireguard']);
    this.tunnels.set(machine, name);
    let secretFile;
    try {
      await this.command('ip', ['link', 'set', 'dev', name, 'alias', alias]);
      secretFile = path.join(this.directory(machine), `tunnel-${crypto.randomUUID()}.tmp`);
      await fs.writeFile(secretFile, `${keys.management.privateKey}\n`, { mode: 0o600, flag: 'wx' });
      const endpoint = isIP(settings.endpoint) === 6 ? `[${settings.endpoint}]` : settings.endpoint;
      await this.command('wg', [
        'set',
        name,
        'private-key',
        secretFile,
        'peer',
        settings.serverPublicKey,
        'endpoint',
        `${endpoint}:${settings.port}`,
        'allowed-ips',
        `${settings.serverIPv4}/32`,
        'persistent-keepalive',
        '25',
      ]);
      await this.command('ip', ['address', 'add', `${settings.managementIPv4}/32`, 'dev', name]);
      await this.command('ip', ['link', 'set', 'dev', name, 'up']);
      await this.command('ip', ['route', 'add', `${settings.serverIPv4}/32`, 'dev', name]);
    } catch (error) {
      await this.disconnect(machine);
      throw error;
    } finally {
      if (secretFile) await fs.rm(secretFile, { force: true });
    }
    return `${settings.sshUser}@${settings.serverIPv4}:${settings.sshPort}`;
  }

  async initialize() {
    if (this.initialized) return;
    await this.privateDirectory(this.storage);
    for (const entry of await fs.readdir(this.storage)) {
      if (/^stage-[a-zA-Z0-9]+$/.test(entry))
        await fs.rm(path.join(this.storage, entry), { recursive: true, force: true });
      if (/^[a-f0-9]{64}$/.test(entry)) {
        const dir = path.join(this.storage, entry);
        await this.privateDirectory(dir);
        for (const file of await fs.readdir(dir)) {
          if (/^(?:identity-|tunnel-)?[a-f0-9-]{36}\.tmp$/.test(file))
            await fs.rm(path.join(dir, file), { force: true });
        }
      }
    }
    const links = JSON.parse(await this.command('ip', ['-j', '-details', 'address', 'show']));
    for (const link of links) {
      if (link.ifalias?.startsWith(this.owner) && /^nx[a-f0-9]{12}$/.test(link.ifname))
        await this.command('ip', ['link', 'delete', 'dev', link.ifname]);
    }
    this.initialized = true;
  }

  async close() {
    await Promise.allSettled([...this.staging].map((root) => this.unstage(root)));
    await Promise.allSettled([...this.tunnels.keys()].map((machine) => this.disconnect(machine)));
  }
}
