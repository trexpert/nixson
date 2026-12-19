import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeJsonAtomic } from '../src/inventory-write.js';
import { OperationCoordinator } from '../src/repository.js';

test('inventory writes create private JSON files and replace complete documents', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-inventory-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'machines', 'web.json');
  await writeJsonAtomic(file, { modules: ['net/wireguard'] });
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), { modules: ['net/wireguard'] });
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  await writeJsonAtomic(file, { modules: [] });
  assert.equal(await fs.readFile(file, 'utf8'), '{\n  "modules": []\n}\n');
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['web.json']);
});

test('failed inventory serialization preserves the document and releases the write lock', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-inventory-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'deployment.json');
  const coordinator = new OperationCoordinator();
  await writeJsonAtomic(file, [{ machine: 'web' }]);
  const original = await fs.readFile(file, 'utf8');
  await assert.rejects(coordinator.withInventoryWrite(() => writeJsonAtomic(file, { invalid: 1n })), TypeError);
  assert.equal(await fs.readFile(file, 'utf8'), original);
  await coordinator.withInventoryWrite(() => writeJsonAtomic(file, []));
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), []);
  assert.deepEqual(await fs.readdir(root), ['deployment.json']);
});
