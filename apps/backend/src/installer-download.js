import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

export async function sendInstaller(res, filename) {
  const file = await fs.open(filename, 'r');
  try {
    const stat = await file.stat();
    res.writeHead(200, {
      'content-type': 'application/x-iso9660-image',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(filename))}`,
      'content-length': stat.size,
      'cache-control': 'no-store',
    });
    try {
      await pipeline(file.createReadStream(), res);
    } catch (error) {
      // A cancelled download closes the response before the ISO finishes streaming.
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE' || !res.destroyed) throw error;
    }
  } finally {
    await file.close();
  }
}

const downloadKey = crypto.randomBytes(32);

export function createInstallerToken(filename, now = Date.now()) {
  const expires = String(now + 60_000);
  const signature = crypto.createHmac('sha256', downloadKey).update(`${expires}:${filename}`).digest('hex');
  return `${expires}.${signature}`;
}

export function verifyInstallerToken(token, filename, now = Date.now()) {
  if (typeof token !== 'string' || !/^\d+\.[a-f0-9]{64}$/.test(token)) return false;
  const [expires, signature] = token.split('.');
  if (Number(expires) <= now || Number(expires) > now + 60_000) return false;
  const expected = crypto.createHmac('sha256', downloadKey).update(`${expires}:${filename}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
