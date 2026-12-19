import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { hashPassword } from '../src/password.js';

test('hashPassword runs mkpasswd through nix-shell and passes special characters over stdin', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'nixson-mkpasswd-'));
  const executable = path.join(directory, 'nix-shell');
  const originalPath = process.env.PATH;
  await writeFile(
    executable,
    `#!/usr/bin/env node
let input = '';
process.stdin.on('data', (chunk) => (input += chunk));
process.stdin.on('end', () => {
  if (process.argv.slice(2).join(' ') !== '-p mkpasswd --run mkpasswd --method=sha-512 --stdin') process.exit(2);
  process.stdout.write('$6$fake$' + Buffer.from(input.slice(0, -1)).toString('base64'));
});
`
  );
  await chmod(executable, 0o755);
  process.env.PATH = `${directory}:${originalPath}`;

  try {
    const password = `spaces $HOME $(touch nope) ' " ; & \\`;
    assert.equal(await hashPassword(password), `$6$fake$${Buffer.from(password).toString('base64')}`);
  } finally {
    process.env.PATH = originalPath;
    await rm(directory, { recursive: true, force: true });
  }
});

test('password helper failures do not expose stderr containing credentials', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'nixson-mkpasswd-error-'));
  const originalPath = process.env.PATH;
  try {
    await writeFile(
      path.join(directory, 'nix-shell'),
      '#!/usr/bin/env node\nprocess.stdin.resume();\n' +
        'process.stdin.on("end", () => { process.stderr.write("credential-canary"); process.exit(1); });\n',
      { mode: 0o700 }
    );
    process.env.PATH = `${directory}:${originalPath}`;
    await assert.rejects(hashPassword('credential-canary'), (error) => {
      assert.match(error.message, /mkpasswd exited with code 1/);
      assert.doesNotMatch(error.message, /credential-canary/);
      return true;
    });
  } finally {
    process.env.PATH = originalPath;
    await rm(directory, { recursive: true, force: true });
  }
});
