import { randomBytes, scrypt as derive, createCipheriv, createDecipheriv } from 'node:crypto';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const scrypt = promisify(derive);
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 };
const fail = (message) => Object.assign(new Error(message), { status: 400 });

export function validateWireGuardFiles(files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw fail('Invalid WireGuard vault files');
  for (const [name, content] of Object.entries(files)) {
    if (
      !/^[a-f0-9]{64}\/(?:identity\.json|installed\.json|custom\.conf|[a-zA-Z0-9_.:-]+\.(?:key|pub|conf))$/.test(
        name
      ) ||
      typeof content !== 'string' ||
      content.length > 65536 ||
      content.includes('\0')
    )
      throw fail('Invalid WireGuard vault file');
  }
  return files;
}

export function validateSecrets(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw fail('Vault must contain a machine object');
  }
  for (const [machine, secrets] of Object.entries(value)) {
    if (/^\$wireguard\/[a-f0-9]{64}$/.test(machine)) {
      if (!secrets || typeof secrets.files !== 'string' || Object.keys(secrets).length !== 1)
        throw fail('Invalid WireGuard vault entry');
      try {
        validateWireGuardFiles(JSON.parse(secrets.files));
      } catch {
        throw fail('Invalid WireGuard vault files');
      }
      continue;
    }
    if (
      !/^(?:\$repository|\$(?:machine|template)\/[a-zA-Z0-9][a-zA-Z0-9._-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*|[a-zA-Z0-9][a-zA-Z0-9._-]*)$/.test(
        machine
      ) ||
      !secrets ||
      typeof secrets !== 'object' ||
      Array.isArray(secrets)
    ) {
      throw fail('Invalid vault machine');
    }
    for (const [field, secret] of Object.entries(secrets)) {
      if (
        !['sshKey', 'sshKeyPassword', 'wheelPassword'].includes(field) ||
        typeof secret !== 'string' ||
        !secret ||
        secret.length > 65536 ||
        secret.includes('\0') ||
        (field !== 'sshKey' && /[\r\n]/.test(secret))
      ) {
        throw fail('Invalid vault credential');
      }
    }
  }
  return value;
}

function passwordCheck(password) {
  if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 1024) {
    throw fail('A vault password of 1–1024 bytes is required');
  }
}

export async function encryptVault(value, password) {
  passwordCheck(password);
  validateSecrets(value);
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = await scrypt(password, salt, 32, SCRYPT_OPTIONS);
  try {
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from('nixson-vault-v1'));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return {
      version: 1,
      salt: salt.toString('base64'),
      nonce: nonce.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
  } finally {
    key.fill(0);
  }
}

export async function decryptVault(envelope, password) {
  passwordCheck(password);
  if (envelope?.version !== 1) throw fail('Unsupported vault version');
  const decode = (field, length) => {
    const value = envelope[field];
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw fail('Invalid vault encoding');
    const decoded = Buffer.from(value, 'base64');
    if (decoded.toString('base64') !== value || (length && decoded.length !== length)) {
      throw fail('Invalid vault encoding');
    }
    return decoded;
  };
  const salt = decode('salt', 16);
  const nonce = decode('nonce', 12);
  const tag = decode('tag', 16);
  const ciphertext = decode('ciphertext');
  const key = await scrypt(password, salt, 32, SCRYPT_OPTIONS);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(Buffer.from('nixson-vault-v1'));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return validateSecrets(JSON.parse(plaintext.toString('utf8')));
  } catch {
    throw fail('Could not unlock vault: wrong password or damaged file');
  } finally {
    key.fill(0);
  }
}

export async function readVault(file, password) {
  return decryptVault(JSON.parse(await fs.readFile(file, 'utf8')), password);
}

export async function writeVault(file, value, password) {
  const encrypted = await encryptVault(value, password);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomBytes(12).toString('hex')}.tmp`;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(encrypted, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

export function generatePassword() {
  return randomBytes(24).toString('base64url');
}

export function deploymentVaultCredentials(vault, machine, template, user) {
  return {
    sshKeyPassword: vault.$repository?.sshKeyPassword,
    wheelPassword:
      vault[`$machine/${machine}/${user}`]?.wheelPassword ??
      vault[`$template/${template}/${user}`]?.wheelPassword ??
      vault[machine]?.wheelPassword,
  };
}
