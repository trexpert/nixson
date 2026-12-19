#!/usr/bin/env node
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { WireGuardInventory } from '../wireguard-inventory.js';
import { VaultWireGuardService } from '../wireguard-vault.js';

// The API and CLI share validation and public inventory writes. Credentials are
// returned only after saving; client private keys are never written to disk.
export function addClient(inventory, machine, input) {
  return inventory.mutate(machine, 'add', input);
}

async function main() {
  const [root, storage, repositoryId, machine, name, ip, ...extra] = process.argv.slice(2);
  if (!ip || extra.length || !/^[a-zA-Z0-9_-]+$/.test(machine))
    throw new Error(
      'Usage: node add-wireguard-client.js REPO_ROOT KEY_STORAGE REPOSITORY_ID MACHINE CLIENT_NAME CLIENT_IP 3<password-file'
    );
  const inventoryRoot = path.join(path.resolve(root), 'inventory');
  const read = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));
  const fileFor = (directory, entry) => {
    if (!/^[a-zA-Z0-9_-]+$/.test(entry)) throw new Error('Invalid inventory name');
    return path.join(inventoryRoot, directory, `${entry}.json`);
  };
  const write = async (file, value) => {
    const temporary = `${file}.${process.pid}.tmp`;
    try {
      await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
      await fs.rename(temporary, file);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  };
  const service = new VaultWireGuardService({
    storage,
    repositoryRoot: root,
    repositoryId,
    vaultFile: path.join(inventoryRoot, 'vault.json'),
  });
  const inventory = new WireGuardInventory({
    service,
    readMachine: (entry) => read(fileFor('machines', entry)),
    readTemplate: (entry) => read(fileFor('templates', entry)),
    readDeployments: async () => {
      const entries = await read(path.join(inventoryRoot, 'deployment.json'));
      return Array.isArray(entries) ? entries : [entries];
    },
    writeMachine: (entry, value) => write(fileFor('machines', entry), value),
    writeDeployments: (value) => write(path.join(inventoryRoot, 'deployment.json'), value),
  });
  const password = readFileSync(3, 'utf8').replace(/\r?\n$/, '');
  const credentials = await service.withUnlocked(password, () => addClient(inventory, machine, { name, ip }));
  process.stdout.write(credentials.config);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
