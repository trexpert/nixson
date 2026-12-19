import crypto from 'node:crypto';
import { isIP } from 'node:net';
import { httpError } from './repository.js';
import { clientConfig, digest, keypair, subnet, validateSettings } from './wireguard.js';

const defaults = {
  enable: false,
  interface: 'wg0',
  port: 51820,
  privateKeyFile: '/var/lib/wireguard/privatekey',
  peers: [],
};
const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
function overlay(base, value) {
  const result = { ...base };
  for (const [key, item] of Object.entries(value || {}))
    result[key] = object(item) && object(result[key]) ? overlay(result[key], item) : item;
  return result;
}

export function effectiveWireGuard(machine, template) {
  const inventory = overlay(template, machine);
  const config = { ...defaults, ...inventory['mod-wireguard'] };
  const assign = (key, value, force) => {
    // Nix merges ordinary list definitions; mkForce replaces the list entirely.
    config[key] =
      key === 'peers' && !force && Array.isArray(config.peers) && Array.isArray(value)
        ? [...config.peers, ...value]
        : value;
  };
  for (const [key, wrapped] of Object.entries(inventory.custom || {})) {
    const value = object(wrapped) && 'value' in wrapped ? wrapped.value : wrapped;
    const force = object(wrapped) && wrapped.priority === 'force';
    if (key === 'mod-wireguard') {
      for (const [field, entry] of Object.entries(value)) assign(field, entry, force);
    } else if (key.startsWith('mod-wireguard.')) assign(key.slice(14), value, force);
  }
  const modules = [...(template.modules || []), ...(machine.modules || [])];
  if (config.enable && !modules.some((id) => id === 'wireguard' || id === 'net/wireguard'))
    throw httpError(400, 'Add the WireGuard module to the machine or template first');
  return config;
}

export class WireGuardInventory {
  constructor({ service, readMachine, readTemplate, readDeployments, writeMachine, writeDeployments }) {
    Object.assign(this, { service, readMachine, readTemplate, readDeployments, writeMachine, writeDeployments });
  }

  async context(name) {
    const machine = await this.readMachine(name);
    const template = await this.readTemplate(machine.template);
    const entries = await this.readDeployments();
    const selected = entries.filter((entry) => entry.machine === name);
    const config = effectiveWireGuard(machine, template);
    if (selected.length !== 1 && config.enable)
      throw httpError(400, 'Managed WireGuard requires exactly one deployment for the machine');
    if (!selected.length) throw httpError(404, 'Deployment not found');
    return { machine, template, entries, deployment: selected[0], config };
  }

  settings(context) {
    if (!context.config.enable) return null;
    const wg = context.deployment.wireguard;
    if (!wg) throw httpError(400, 'Complete WireGuard setup before deployment');
    const settings = { ...wg, ...context.config };
    delete settings.userPeers;
    validateSettings(settings);
    if (
      !settings.peers.some(
        (peer) => peer.ip === settings.managementIPv4 && peer.pubkey === settings.managementPublicKey
      )
    )
      throw httpError(
        400,
        'WireGuard management peer is missing or changed; forget WireGuard setup and configure it again'
      );
    return settings;
  }

  async checkSubnets(name, settings) {
    for (const entry of await this.readDeployments()) {
      if (entry.machine === name || !entry.wireguard) continue;
      const other = await this.context(entry.machine);
      const installed = await this.service.installed(entry.machine);
      if (
        (other.config.enable && subnet(other.config.serverIPv4 || '') === subnet(settings.serverIPv4)) ||
        (installed && subnet(installed.serverIPv4) === subnet(settings.serverIPv4))
      )
        throw httpError(400, `WireGuard subnet conflicts with ${entry.machine}`);
    }
  }

  async prepareAnywhere(name) {
    const context = await this.context(name);
    if (!context.config.enable) return null;
    const match = /^([^@]+)@(\[[^\]]+\]|[^:]+):([0-9]+)$/.exec(context.deployment.target);
    const endpoint = match?.[2].replace(/^\[|\]$/g, '');
    if (!endpoint || !isIP(endpoint)) throw httpError(400, 'WireGuard deployment target must be an IP address');
    if (isIP(context.config.serverIPv4 || '') !== 4)
      throw httpError(400, 'WireGuard serverIPv4 must define the tunnel /24');
    const prefix = context.config.serverIPv4.split('.').slice(0, 3).join('.');
    const settings = {
      ...context.config,
      serverIPv4: `${prefix}.1`,
      managementIPv4: `${prefix}.10`,
      endpoint,
      sshUser: match[1],
      sshPort: Number(match[3]),
    };
    // Reserve .10 for Nixson; manually configured client peers remain untouched.
    settings.peers = settings.peers.filter((peer) => peer.ip !== settings.managementIPv4);
    validateSettings(settings);
    await this.checkSubnets(name, settings);
    const keys = await this.service.generate(name, settings);
    settings.serverPublicKey = keys.server.publicKey;
    settings.managementPublicKey = keys.management.publicKey;
    settings.peers.push({ ip: settings.managementIPv4, pubkey: keys.management.publicKey });
    context.machine['mod-wireguard'] = { ...context.machine['mod-wireguard'], serverIPv4: settings.serverIPv4 };
    const custom = { ...context.template.custom, ...context.machine.custom };
    if (Object.keys(custom).some((key) => key === 'mod-wireguard' || key === 'mod-wireguard.serverIPv4'))
      context.machine.custom = {
        ...context.machine.custom,
        'mod-wireguard.serverIPv4': { value: settings.serverIPv4, priority: 'force' },
      };
    context.config = settings;
    context.deployment.wireguard = {
      endpoint,
      managementIPv4: settings.managementIPv4,
      sshUser: settings.sshUser,
      sshPort: settings.sshPort,
      serverPublicKey: settings.serverPublicKey,
      managementPublicKey: settings.managementPublicKey,
    };
    this.materialize(context, settings.peers);
    await this.save(name, context);
    return settings;
  }

  async prepareRebuild(name) {
    const context = await this.context(name);
    if (!context.config.enable) return null;
    if (!context.deployment.wireguard && !(await this.service.installed(name))) return this.prepareAnywhere(name);
    return this.desired(name);
  }

  async desired(name) {
    const settings = this.settings(await this.context(name));
    if (settings) await this.checkSubnets(name, settings);
    return settings;
  }

  async view(name) {
    const context = await this.context(name);
    const wg = context.deployment.wireguard;
    const installed = await this.service.installed(name);
    let state = this.service.unlocked === false ? 'vault locked; unlock on deployment' : 'unknown';
    if (wg && context.config.enable && this.service.unlocked !== false) {
      try {
        const desired = this.settings(context);
        state = installed ? (digest(installed) === digest(desired) ? 'deployed' : 'pending') : 'not installed';
      } catch {
        state = 'invalid settings; forget WireGuard setup and configure it again';
      }
    }
    return { enabled: context.config.enable, wireguard: wg || null, peers: context.config.peers, state };
  }

  materialize(context, peers) {
    context.machine['mod-wireguard'] = { ...context.machine['mod-wireguard'], peers };
    // Nix custom values are merged after direct options. Override inherited custom
    // peers as well, without discarding any other effective settings or peers.
    const custom = { ...context.template.custom, ...context.machine.custom };
    if (Object.keys(custom).some((key) => key === 'mod-wireguard' || key === 'mod-wireguard.peers')) {
      context.machine.custom = {
        ...context.machine.custom,
        'mod-wireguard.peers': { value: peers, priority: 'force' },
      };
    }
  }

  async save(name, context) {
    const settings = this.settings({ ...context, config: effectiveWireGuard(context.machine, context.template) });
    if (settings) await this.checkSubnets(name, settings);
    await this.persist(name, context);
  }

  async persist(name, context) {
    // Both writes are serialized by the caller. Roll back the public module edit
    // if metadata cannot be saved; never return credentials before both succeed.
    const previous = await this.readMachine(name);
    await this.writeMachine(name, context.machine);
    try {
      await this.writeDeployments(context.entries);
    } catch (error) {
      await this.writeMachine(name, previous);
      throw error;
    }
  }

  async forget(name) {
    const context = await this.context(name);
    const wg = context.deployment.wireguard;
    const managedKeys = new Set([wg?.managementPublicKey, ...(wg?.userPeers || []).map((peer) => peer.pubkey)]);
    this.materialize(
      context,
      context.config.peers.filter((peer) => !managedKeys.has(peer.pubkey))
    );
    delete context.deployment.wireguard;
    // Recovery must work even when current settings or stored keys are invalid.
    await this.service.disconnect(name);
    await this.persist(name, context);
    await this.service.forget(name);
    return {};
  }

  async setup(name, input) {
    const context = await this.context(name);
    if (!context.config.enable) throw httpError(400, 'Enable the WireGuard module in machine settings first');
    const previous = context.deployment.wireguard;
    if (previous) throw httpError(409, 'Forget WireGuard setup before configuring it again');
    const connection = {
      endpoint: input?.endpoint,
      managementIPv4: input?.managementIPv4,
      sshUser: input?.sshUser,
      sshPort: input?.sshPort,
    };
    if (typeof connection.managementIPv4 !== 'string' || isIP(connection.managementIPv4) !== 4)
      throw httpError(400, 'Nixson WireGuard address must be a usable IPv4 address');
    const serverIPv4 = `${connection.managementIPv4.split('.').slice(0, 3).join('.')}.1`;
    context.machine['mod-wireguard'] = { ...context.machine['mod-wireguard'], serverIPv4 };
    const custom = { ...context.template.custom, ...context.machine.custom };
    if (Object.keys(custom).some((key) => key === 'mod-wireguard' || key === 'mod-wireguard.serverIPv4')) {
      context.machine.custom = {
        ...context.machine.custom,
        'mod-wireguard.serverIPv4': { value: serverIPv4, priority: 'force' },
      };
    }
    context.config = effectiveWireGuard(context.machine, context.template);
    validateSettings({ ...connection, ...context.config });
    const keys = await this.service.identities(name, previous);
    const wg = {
      ...connection,
      serverPublicKey: keys.server.publicKey,
      managementPublicKey: keys.management.publicKey,
      userPeers: previous?.userPeers || [],
    };
    const peers = context.config.peers.filter((peer) => peer.pubkey !== keys.management.publicKey);
    peers.push({ ip: wg.managementIPv4, pubkey: wg.managementPublicKey });
    context.deployment.wireguard = wg;
    this.materialize(context, peers);
    await this.save(name, context);
    return this.view(name);
  }

  async mutate(name, action, input) {
    const context = await this.context(name);
    const settings = this.settings(context);
    if (!settings) throw httpError(400, 'WireGuard is disabled');
    await this.service.identities(name, settings);
    const wg = context.deployment.wireguard;
    const users = [...(wg.userPeers || [])];
    let peer = users.find((entry) => entry.id === input?.id);
    if (action !== 'add' && !peer) throw httpError(404, 'User peer not found');
    let pair;
    if (action === 'add') {
      if (
        typeof input?.name !== 'string' ||
        !input.name.trim() ||
        input.name.length > 80 ||
        /[\r\n\x00-\x1f]/.test(input.name)
      )
        throw httpError(400, 'A peer name of 1–80 characters is required');
      if (users.some((entry) => entry.name === input.name.trim())) throw httpError(400, 'Peer name already exists');
      peer = { id: crypto.randomUUID(), name: input.name.trim(), ip: input.ip };
      users.push(peer);
    }
    const peers = context.config.peers.filter((entry) => entry.pubkey !== peer.pubkey);
    if (action === 'add' || action === 'renew') {
      pair = keypair();
      peer.pubkey = pair.publicKey;
      peer.revoked = false;
      peers.push({ ip: peer.ip, pubkey: peer.pubkey });
    } else if (action === 'revoke') peer.revoked = true;
    else if (action === 'remove') users.splice(users.indexOf(peer), 1);
    else throw httpError(400, 'Unknown peer action');
    wg.userPeers = users;
    this.materialize(context, peers);
    await this.save(name, context);
    return pair ? { privateKey: pair.privateKey, config: clientConfig(settings, pair, peer.ip) } : {};
  }
}
