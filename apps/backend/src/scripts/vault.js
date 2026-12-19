import { promises as fs, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readVault, writeVault, validateSecrets } from '../vault.js';

// The password is supplied on a dedicated descriptor, never in argv or the environment.
async function main() {
  const [action, file] = process.argv.slice(2);
  if (!['open', 'edit'].includes(action) || !file) {
    throw new Error('Usage: node apps/backend/src/scripts/vault.js open|edit VAULT_FILE 3<password-file');
  }
  const password = readFileSync(3, 'utf8').replace(/\r?\n$/, '');
  let value;
  try {
    value = await readVault(file, password);
  } catch (error) {
    if (action !== 'edit' || error.code !== 'ENOENT') throw error;
    value = {};
  }
  if (action === 'open') {
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
    return;
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nixson-vault-'));
  const plaintext = path.join(directory, 'vault.json');
  try {
    await fs.writeFile(plaintext, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    const result = spawnSync(process.env.EDITOR || 'vi', [plaintext], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Editor failed; vault unchanged');
    try {
      value = JSON.parse(await fs.readFile(plaintext, 'utf8'));
    } catch {
      throw new Error('Invalid edited vault JSON; vault unchanged');
    }
    validateSecrets(value);
    await writeVault(file, value, password);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
