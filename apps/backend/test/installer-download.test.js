import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createInstallerToken, sendInstaller, verifyInstallerToken } from '../src/installer-download.js';

async function fixture(t, contents) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-download-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'nixos-minimal-26.11.20261115.abcdef-x86_64-linux.iso');
  await fs.writeFile(filename, contents);
  let complete;
  let fail;
  const finished = new Promise((resolve, reject) => {
    complete = resolve;
    fail = reject;
  });
  const server = http.createServer((req, res) => {
    sendInstaller(res, filename).then(complete, fail);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, finished };
}

test('installer download sends the complete file and attachment headers', async (t) => {
  const contents = Buffer.alloc(256 * 1024, 42);
  const { url, finished } = await fixture(t, contents);
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-length'), String(contents.length));
  assert.equal(response.headers.get('content-type'), 'application/x-iso9660-image');
  assert.equal(
    response.headers.get('content-disposition'),
    "attachment; filename*=UTF-8''nixos-minimal-26.11.20261115.abcdef-x86_64-linux.iso"
  );
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), contents);
  await finished;
});

test('installer download tolerates a client disconnect during streaming', async (t) => {
  const { url, finished } = await fixture(t, Buffer.alloc(16 * 1024 * 1024));
  await new Promise((resolve, reject) => {
    http
      .get(url, (response) => {
        response.once('data', () => {
          response.destroy();
          resolve();
        });
        response.on('error', reject);
      })
      .on('error', reject);
  });
  await finished;
});

test('installer download preserves file errors before sending headers', async () => {
  await assert.rejects(sendInstaller({}, '/nonexistent/nixson/installer.iso'), { code: 'ENOENT' });
});

test('installer grants expire and authorize only the requested file', () => {
  const now = 1_000_000;
  const token = createInstallerToken('/tmp/installer.iso', now);
  assert.equal(verifyInstallerToken(token, '/tmp/installer.iso', now), true);
  assert.equal(verifyInstallerToken(token, '/tmp/other.iso', now), false);
  assert.equal(verifyInstallerToken(token, '/tmp/installer.iso', now + 60_000), false);
  assert.equal(verifyInstallerToken(`0${token}`, '/tmp/installer.iso', now), false);
  for (const invalid of [null, '', 'invalid', `${now + 120_000}.` + '0'.repeat(64)]) {
    assert.equal(verifyInstallerToken(invalid, '/tmp/installer.iso', now), false);
  }
});
