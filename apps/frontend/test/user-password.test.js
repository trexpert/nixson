import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('user dialog hashes a supplied password without exposing it in the template', async () => {
  const source = await readFile(new URL('../src/components/user-management.tsx', import.meta.url), 'utf8');

  assert.match(source, /<PasswordField value=\{password\}/);
  assert.match(source, /Store in vault/);
  assert.match(source, /userPassword: password, user: trimmedName, subject, name: inventoryName/);
  assert.match(source, /api<\{ hashedPassword: string \}>\(storeInVault \? '\/vault\/save' : '\/password-hash'/);
  assert.match(source, /const savedDraft = password[\s\S]+\n\s*: draft;/);
  assert.doesNotMatch(source, /setDraft\(\{[^}]*password/s);
});
