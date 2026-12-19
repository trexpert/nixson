import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const mode = process.argv[2];
if (!['format', 'format:check', 'lint'].includes(mode)) {
  throw new Error('Usage: node scripts/quality.mjs format|format:check|lint');
}

// Include current tracked and untracked files without visiting dependencies.
const listing = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
  encoding: 'utf8',
});
if (listing.status !== 0) throw new Error(listing.stderr || 'Cannot list repository files');
const files = [...new Set(listing.stdout.split('\0').filter(Boolean))].filter(
  (file) =>
    !/^(?:\.ai\/|nix\/inventory\/|inventory\/|hosts\/hardware\/|\.secrets\/)/.test(file) &&
    !/(?:^|\/)(?:node_modules|vendor|dist)\//.test(file) &&
    !/(?:^|\/)(?:[^/]*lock(?:\.json|\.yaml)?|CLAUDE_REPORT\.md|CLAUDE_BLOCKED\.md)$/.test(file) &&
    existsSync(file)
);
let failed = false;
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) console.error(`${command}: ${result.error.message}`);
  if (result.error || result.status !== 0) failed = true;
  return result;
}
function available(command, version) {
  const result = spawnSync(command, ['--version'], { encoding: 'utf8' });
  if (
    result.error ||
    result.status !== 0 ||
    !new RegExp(`\\bv?${version.replaceAll('.', '\\.')}\\b`).test(result.stdout)
  ) {
    console.error(`${command} ${version} is required locally; see the Development section of README.md`);
    failed = true;
    return false;
  }
  return true;
}
const shellFiles = files.filter((file) => file.endsWith('.sh'));
const nixFiles = files.filter((file) => file.endsWith('.nix'));
const shellDialect = (file) => (/^#!.*\bsh\s*(?:\n|$)/.test(readFileSync(file, 'utf8')) ? 'sh' : 'bash');
const require = createRequire(new URL('../apps/frontend/package.json', import.meta.url));

if (mode === 'lint') {
  for (const file of files.filter((file) => /\.(?:js|mjs|cjs)$/.test(file))) run(process.execPath, ['--check', file]);
  try {
    run(process.execPath, [require.resolve('typescript/bin/tsc'), '--project', 'apps/frontend/tsconfig.json', '--noEmit']);
  } catch {
    console.error('Local TypeScript is missing; install locked dependencies first');
    failed = true;
  }
  if (available('shellcheck', '0.10.0')) {
    for (const file of shellFiles) run('shellcheck', ['--shell', shellDialect(file), file]);
  }
  if (available('nix-instantiate', '2.35.2')) {
    for (const file of nixFiles) run('nix-instantiate', ['--parse', file], { stdio: ['ignore', 'ignore', 'inherit'] });
  }
} else {
  try {
    const packagePath = require.resolve('prettier/package.json');
    if (JSON.parse(readFileSync(packagePath, 'utf8')).version !== '3.9.9') throw new Error('Expected Prettier 3.9.9');
    run(process.execPath, [
      join(dirname(packagePath), 'bin/prettier.cjs'),
      mode === 'format' ? '--write' : '--check',
      '--ignore-unknown',
      ...files,
    ]);
  } catch (error) {
    console.error(`Local Prettier 3.9.9 is required: ${error.message}`);
    failed = true;
  }
  if (available('shfmt', '3.12.0')) {
    for (const file of shellFiles) run('shfmt', [mode === 'format' ? '-w' : '-d', '-ln', shellDialect(file), file]);
  }
  if (available('nixfmt', '1.0.0')) {
    for (const file of nixFiles) run('nixfmt', [...(mode === 'format' ? [] : ['--check']), file]);
  }
}
process.exitCode = failed ? 1 : 0;
