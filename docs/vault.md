# Deployment vault

Each repository has one shared `inventory/vault.json`, encrypted with one vault
password. Use **Vault Config** beside Upgrade and the ISO buttons to create it, including an
empty vault, and optionally save the globally configured SSH private key passphrase.
Once the vault exists, this dialog only changes the vault password: enter the
current password and confirm a new password. Stored credentials are preserved. The private
key itself is never accepted by this UI or the deployment API. Leave the key
passphrase blank to preserve its saved value. Use a strong, unique vault password;
there is no recovery or server-side password storage.

In machine or template **User management**, enter or generate a password using the
random icon, optionally reveal it with the eye icon, and select **Store in vault**.
Enter the repository vault password and click **Apply user**. The backend hashes
the same password for the Nix user configuration and encrypts the plaintext in the
vault. Save the machine or template afterwards to persist its user configuration.
Saving a vault credential alone does not update the remote machine; deploy the
saved configuration to activate its password. Save a new machine/template first
before storing its credentials. Unchecked passwords are only hashed.

The decrypted JSON contains repository settings and scoped user entries:

```json
{
  "$repository": { "sshKeyPassword": "global-key-passphrase" },
  "$machine/example/nixson": { "wheelPassword": "machine-user-password" },
  "$template/base/nixson": { "wheelPassword": "template-user-password" }
}
```

For Anywhere or Rebuild, enter the vault password once in the deployment dialog.
The configured global SSH key is always used. The target login user selects the
machine's stored password, falling back to its template's password. The saved
SSH key passphrase answers the first key prompt, and the user password answers the
first sudo prompt; later prompts use manual entry. Rebuild first validates the stored
password with sudo on the target. If rejected, enter the current sudo password
when prompted; rebuild uses that accepted password to activate the saved user
configuration. On subsequent rebuilds the new stored user password will work.
Leave the vault password blank for interactive prompts. Enable **Use sudo** and **Ask for sudo password** on
rebuild targets that need them. Credentials are excluded from operation status and
events. Serve the UI/API over HTTPS and restrict access to trusted administrators.

Legacy machine entries with `wheelPassword` remain a fallback. Legacy `sshKey`
fields are readable by the manual editor for migration, but deployments ignore
them: remove these fields manually and configure the global key instead. Rename
or remove scoped entries with the manual editor when renaming/deleting inventory
items or users. To clear a saved SSH passphrase, remove `sshKeyPassword` manually.

**Apply** commits and pushes the encrypted file under the existing inventory
policy; deployment completion also includes it in its normal commit. Never commit
a decrypted vault. Git history retains older encrypted credentials. No sample
vault or default shared password is committed.

## Manual administration

Run from the application source checkout with Node.js 26.15.0, against the actual
managed repository file (or `INVENTORY_ROOT/vault.json` in standalone mode).
No Nix, age, SOPS, or downloaded packages are required. In Bash:

```bash
read -r -s -p 'Vault password: ' vault_password
printf '\n'
node apps/backend/src/scripts/vault.js open /repo/inventory/vault.json 3< <(printf '%s' "$vault_password")
# EDITOR must be an executable name/path, without shell arguments.
EDITOR=vi node apps/backend/src/scripts/vault.js edit /repo/inventory/vault.json 3< <(printf '%s' "$vault_password")
unset vault_password
```

`open` prints plaintext to your terminal; avoid redirecting it into the repository.
`edit` decrypts into a private temporary file outside the repository, validates the
edited JSON, and atomically replaces only the encrypted vault. It also creates a
new vault if the path is missing. Stop the backend and other inventory writers before
editing manually, then restart it after saving. Configure your editor to disable
backups, swap files, persistent undo, and cloud syncing for this file. Temporary plaintext is removed on normal
exit, including validation/editor errors; clean up after a crash. Commit the
resulting encrypted file with Apply or normal Git administration.

## Format and technology choice

This version uses Node's built-in scrypt (N=16384, r=8, p=1, 32-byte key) and
AES-256-GCM with a fresh 16-byte salt, 12-byte nonce, and 16-byte authentication tag
for every write. The authenticated format label is `nixson-vault-v1`. The JSON
envelope has `version`, `salt`, `nonce`, `tag`, and `ciphertext`; binary values are
base64. Unsupported versions, a wrong password, or modified authenticated data
fail closed. Whole-file encryption hides machine names as well as credentials.

Age provides an interoperable, mature encrypted-file format but would require
shipping an executable and automating its passphrase interface. SOPS adds structured
secret editing and recipient/key management, useful for a team with an existing
key infrastructure. Neither dependency is currently present. This small versioned
format fits the requested single shared password and existing Node runtime, at the
cost of requiring the supplied Node tool rather than standard age/SOPS clients.
It does not provide recipient rotation, mergeable plaintext diffs, or protection
from an attacker who already controls the running backend. Git history retains
older encrypted credentials; use a strong password and rotate compromised machine
credentials.

## Backup and recovery

Back up `vault.json` as ciphertext together with the matching inventory and
repository, including local uncommitted changes. Stop the backend and manual
writers first. Save the shared vault password separately; the backend cannot
recover or reset it. Test opening a backup on a trusted offline machine using the
CLI above, without saving or logging its plaintext. See [full backup scope](../README.md#remote-access-and-backups)
for external SSH keys, host approvals, and Compose volumes.

The encrypted payload also contains generated WireGuard server/management keys,
custom connections, and last-installed connection state. WireGuard entries are
scoped by repository URL; restore the exact `NIX_REPOSITORY` identity. The current
global SSH private key remains an external file and must be backed up separately.
User client private keys are shown/downloaded once and are not recoverable from
this vault; preserve client configurations securely or renew and deploy the peer.

For a damaged file or wrong password, preserve the original and restore a known
good encrypted backup while all writers are stopped. Supply that backup's password,
then verify inventory and installed target state before deploying. An older backup
may contain obsolete sudo credentials or WireGuard identities. Restoring it does
not revert a target's passwords, keys, or running configuration; use current access
or rescue installation to reconcile them. If no usable backup/password exists,
the encrypted credentials are lost: recover external target access, rotate affected
credentials, and create a replacement vault only after preserving the old file.

Changing the vault password re-encrypts the current file; it does not rotate target
credentials or re-encrypt older Git history/backups. Anyone holding an old password
and old ciphertext may still recover those old secrets. Rotate exposed SSH keys,
user passwords, and WireGuard identities separately. Apply/deployment completion
push encrypted vault changes; Reset or volume deletion can destroy changes that
were never backed up. Never commit decrypted vault data or password files.
