import { spawn } from 'node:child_process';

export function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const child = spawn('nix-shell', ['-p', 'mkpasswd', '--run', 'mkpasswd --stdin'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stdout = [];

    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.resume();
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`mkpasswd exited with code ${code}`));
        return;
      }

      const hashedPassword = Buffer.concat(stdout).toString().trim();
      if (!hashedPassword) {
        reject(new Error('mkpasswd returned an empty password hash'));
        return;
      }
      resolve(hashedPassword);
    });

    child.stdin.end(`${password}\n`);
  });
}
