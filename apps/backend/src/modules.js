import { promises as fs } from 'node:fs';
import path from 'node:path';

export function sortModuleIds(ids) {
  return [...ids].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

async function readBuilder(modulesDir, id) {
  try {
    const schema = JSON.parse(await fs.readFile(path.join(modulesDir, `${id}.json`), 'utf8'));
    const prefix = `mod-${id}.`;
    return Object.fromEntries(
      Object.entries(schema).map(([name, option]) => [
        name.startsWith(prefix) ? name.slice(prefix.length) : name,
        option,
      ])
    );
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function listModules(modulesDir) {
  const entries = await fs.readdir(modulesDir, { withFileTypes: true });
  const ids = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.nix') && entry.name !== 'inventory.nix')
    .map((entry) => entry.name.slice(0, -4));
  const modules = await Promise.all(
    ids.map(async (id) => {
      const [options, source] = await Promise.all([
        readBuilder(modulesDir, id),
        fs.readFile(path.join(modulesDir, `${id}.nix`), 'utf8'),
      ]);
      return {
        id,
        configured: options !== null,
        options: options ?? {},
        source,
      };
    })
  );
  return modules.sort((a, b) => a.id.toLowerCase().localeCompare(b.id.toLowerCase()));
}
