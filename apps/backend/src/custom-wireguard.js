import { isIP } from 'node:net';
import { httpError } from './repository.js';

// Accept connection data only: wg-quick hooks and other executable directives are unsupported.
export function parseCustomWireGuard(config) {
  const invalid = () => {
    throw httpError(
      400,
      'Invalid custom WireGuard configuration. Use one Interface (PrivateKey, Address; optional MTU) and one Peer ' +
        '(PublicKey, Endpoint, AllowedIPs; optional PresharedKey, PersistentKeepalive).'
    );
  };
  if (typeof config !== 'string' || config.length > 16384) invalid();
  const sections = { Interface: {}, Peer: {} };
  let section;
  const seen = new Set();
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const header = /^\[(Interface|Peer)\]$/.exec(line);
    if (header) {
      section = header[1];
      if (seen.has(section)) invalid();
      seen.add(section);
      continue;
    }
    const entry = /^(\w+)\s*=\s*(.+)$/.exec(line);
    if (!section || !entry || Object.hasOwn(sections[section], entry[1])) invalid();
    const allowed =
      section === 'Interface'
        ? ['PrivateKey', 'Address', 'MTU']
        : ['PublicKey', 'Endpoint', 'AllowedIPs', 'PresharedKey', 'PersistentKeepalive'];
    if (!allowed.includes(entry[1])) invalid();
    sections[section][entry[1]] = entry[2].trim();
  }
  const local = sections.Interface;
  const peer = sections.Peer;
  const key = /^[A-Za-z0-9+/]{43}=$/;
  if (!key.test(local.PrivateKey) || !key.test(peer.PublicKey) || (peer.PresharedKey && !key.test(peer.PresharedKey)))
    invalid();
  const cidrs = (value) => {
    if (!value) invalid();
    return value.split(',').map((part) => {
      const cidr = part.trim();
      const [ip, prefix, extra] = cidr.split('/');
      const family = isIP(ip);
      // Explicit destination routes avoid wg-quick's policy routing and default-route replacement.
      if (
        !family ||
        extra !== undefined ||
        !/^\d+$/.test(prefix) ||
        Number(prefix) < 1 ||
        Number(prefix) > (family === 4 ? 32 : 128)
      )
        invalid();
      return cidr;
    });
  };
  const addresses = cidrs(local.Address);
  const routes = cidrs(peer.AllowedIPs);
  const endpoint = /^(?:\[([a-fA-F0-9:]+)\]|([a-zA-Z0-9][a-zA-Z0-9.-]*)):(\d+)$/.exec(peer.Endpoint || '');
  if (!endpoint || (endpoint[1] && isIP(endpoint[1]) !== 6) || Number(endpoint[3]) < 1 || Number(endpoint[3]) > 65535)
    invalid();
  const keepalive = peer.PersistentKeepalive ?? '25';
  if (!/^\d+$/.test(keepalive) || Number(keepalive) > 65535) invalid();
  const mtu = local.MTU;
  if (mtu !== undefined && (!/^\d+$/.test(mtu) || Number(mtu) < 68 || Number(mtu) > 65535)) invalid();
  return {
    mtu,
    privateKey: local.PrivateKey,
    publicKey: peer.PublicKey,
    presharedKey: peer.PresharedKey,
    endpoint: peer.Endpoint,
    addresses,
    routes,
    keepalive,
  };
}
