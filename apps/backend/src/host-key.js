import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const HOST_KEY_FAILURE = /host key verification failed|remote host identification has changed/i;
const NEGOTIATED_KEY = /server host key:\s*([^\s]+)\s+(SHA256:[A-Za-z0-9+/]+)/i;

export function parseSshDestination(remote) {
  if (/^ssh:\/\//i.test(remote)) {
    const url = new URL(remote);
    return { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 22) };
  }
  const match = remote.match(/^(?:[^@/:]+@)?(\[[^\]]+\]|[^:]+):.+$/);
  if (!match) return null;
  return { host: match[1].replace(/^\[|\]$/g, ''), port: 22 };
}

export function knownHostName(host, port) {
  return Number(port) === 22 ? host : `[${host}]:${port}`;
}

export function fingerprint(key) {
  return `SHA256:${crypto.createHash('sha256').update(Buffer.from(key, 'base64')).digest('base64').replace(/=+$/, '')}`;
}

export function safeSshError(error) {
  return (
    String(error?.stderr || error?.message || 'SSH operation failed')
      .split('\n')
      .filter((line) => !/^debug\d*:|^server host key:/i.test(line.trim()))
      .join(' ')
      .trim() || 'SSH operation failed'
  );
}

export class HostKeyService extends EventEmitter {
  constructor({ file, exec = execFileAsync, filesystem = fs, timeoutMs = 5 * 60 * 1000 }) {
    super();
    this.file = file;
    this.exec = exec;
    this.fs = filesystem;
    this.timeoutMs = timeoutMs;
    this.pending = null;
  }

  sshOptions() {
    return ['-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${this.file}`, '-o', 'LogLevel=DEBUG1'];
  }

  publicRequest() {
    return this.pending?.public ?? null;
  }

  async initialize() {
    await this.fs.mkdir(path.dirname(this.file), { recursive: true });
    await this.fs.appendFile(this.file, '', { mode: 0o600 });
    await this.fs.chmod(this.file, 0o600);
  }

  async pause(error, destination, operation) {
    if (!HOST_KEY_FAILURE.test(String(error?.stderr || error?.message || ''))) throw error;
    if (this.pending) throw new Error('Another host-key approval is pending');
    const negotiated = String(error?.stderr || error?.message || '').match(NEGOTIATED_KEY);
    if (!negotiated) throw error;
    const [keyType, expectedFingerprint] = negotiated.slice(1);
    const offered = await this.probe(destination, keyType);
    if (!offered || fingerprint(offered.key) !== expectedFingerprint) throw error;
    const old = await this.entries(destination);
    if (old.some((entry) => entry.type === offered.type && entry.key === offered.key)) {
      await this.write(destination, offered);
      return;
    }
    const now = Date.now();
    const publicRequest = {
      id: crypto.randomUUID(),
      kind: old.length ? 'changed' : 'unknown',
      host: destination.host,
      port: Number(destination.port),
      keyType,
      oldFingerprints: old.map((entry) => fingerprint(entry.key)),
      newFingerprint: expectedFingerprint,
      operation,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.timeoutMs).toISOString(),
    };
    const decision = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending?.public.id !== publicRequest.id) return;
        this.pending = null;
        reject(new Error('Host-key approval expired; operation was not resumed'));
        this.emit('resolved', publicRequest, 'expired');
      }, this.timeoutMs);
      this.pending = { public: publicRequest, offered, destination, resolve, reject, timer };
    });
    this.emit('required', publicRequest);
    await decision;
  }

  async approve(id) {
    const pending = this.consume(id);
    try {
      const offered = await this.probe(pending.destination, pending.offered.type);
      if (!offered || offered.key !== pending.offered.key)
        throw new Error('The offered host key changed; known hosts was not updated');
      await this.write(pending.destination, offered);
      pending.resolve();
      this.emit('resolved', pending.public, 'approved');
      return pending.public.operation;
    } catch (error) {
      pending.reject(error);
      this.emit('resolved', pending.public, 'failed');
      throw error;
    }
  }

  decline(id) {
    const pending = this.consume(id);
    pending.reject(new Error('Host key was declined; operation was not resumed'));
    this.emit('resolved', pending.public, 'declined');
  }

  consume(id) {
    if (!this.pending || this.pending.public.id !== id) {
      const error = new Error('Host-key request is no longer current');
      error.status = 409;
      throw error;
    }
    const pending = this.pending;
    this.pending = null;
    clearTimeout(pending.timer);
    return pending;
  }

  async probe({ host, port }, keyType) {
    const scanType = keyType.startsWith('ssh-') ? keyType.slice(4) : keyType.startsWith('ecdsa-') ? 'ecdsa' : keyType;
    const { stdout } = await this.exec('ssh-keyscan', ['-T', '10', '-p', String(port), '-t', scanType, host]);
    const line = stdout.split('\n').find((value) => value && !value.startsWith('#'));
    const fields = line?.trim().split(/\s+/);
    if (!fields || fields.length < 3 || fields[1] !== keyType) return null;
    return { type: fields[1], key: fields[2] };
  }

  async entries(destination) {
    const target = knownHostName(destination.host, destination.port);
    const content = await this.fs.readFile(this.file, 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    return content
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter((fields) => fields.length >= 3 && fields[0].split(',').includes(target))
      .map((fields) => ({ type: fields[1], key: fields[2] }));
  }

  async write(destination, offered) {
    await this.initialize();
    const target = knownHostName(destination.host, destination.port);
    const content = await this.fs.readFile(this.file, 'utf8');
    const kept = content.split('\n').map((line) => {
      const match = line.match(/^(\s*)(\S+)(\s+.*)$/);
      if (!match) return line;
      const names = match[2].split(',');
      if (!names.includes(target)) return line;
      const retained = names.filter((name) => name !== target);
      return retained.length ? `${match[1]}${retained.join(',')}${match[3]}` : '';
    });
    while (kept.at(-1) === '') kept.pop();
    kept.push(`${target} ${offered.type} ${offered.key}`, '');
    const temp = path.join(path.dirname(this.file), `.${path.basename(this.file)}.${crypto.randomUUID()}.tmp`);
    try {
      await this.fs.writeFile(temp, kept.join('\n'), { mode: 0o600 });
      await this.fs.chmod(temp, 0o600);
      await this.fs.rename(temp, this.file);
    } catch (error) {
      await this.fs.unlink(temp).catch(() => {});
      throw error;
    }
  }
}
