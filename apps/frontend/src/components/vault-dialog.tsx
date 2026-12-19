import { useEffect, useState } from 'react';
import { api } from '../api';
import { Dialog } from './dialog';

type Props = {
  machine?: string;
  mode: 'save' | 'deploy';
  deployLabel?: string;
  onClose: () => void;
  onDeploy?: (credentials: { vaultPassword: string }) => Promise<void>;
  onSaved: () => Promise<void>;
};

export function VaultDialog({ machine, mode, deployLabel = 'Deploy', onClose, onDeploy, onSaved }: Props) {
  const [exists, setExists] = useState<boolean | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [sshKeyPassword, setSshKeyPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode !== 'save') return;
    let stopped = false;
    api<{ exists: boolean }>('/vault')
      .then((status) => {
        if (!stopped) setExists(status.exists);
      })
      .catch((cause) => {
        if (!stopped) setError(cause instanceof Error ? cause.message : 'Could not read vault status');
      });
    return () => {
      stopped = true;
    };
  }, [mode]);

  const targetPassword = exists ? newPassword : password;

  async function submit() {
    setBusy(true);
    setError('');
    try {
      if (mode === 'deploy') {
        await onDeploy?.({ vaultPassword: password });
      } else {
        await api(exists ? '/vault/password' : '/vault/save', {
          method: 'POST',
          body: JSON.stringify(exists ? { password, newPassword } : { password, sshKeyPassword }),
        });
        await onSaved();
      }
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Vault operation failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      title={mode === 'save' ? 'Vault Config' : `Vault unlock · ${machine}`}
      submitLabel={
        busy ? 'Working…' : mode === 'save' ? (exists ? 'Change password' : 'Encrypt and save') : deployLabel
      }
      submitDisabled={
        busy ||
        (mode === 'save' && (exists === null || !password || !targetPassword || targetPassword !== confirmation))
      }
      dismissible={!busy}
      onClose={onClose}
      onSubmit={submit}
    >
      <p>
        {mode === 'save'
          ? exists
            ? 'Change the repository vault password. Stored credentials are preserved. Apply commits the encrypted file.'
            : 'Create the shared repository vault. Apply commits the encrypted file. Store user passwords in user management.'
          : 'Unlock the repository vault for this operation. WireGuard keys require the vault password; a batch asks only once. Leave blank only when no WireGuard keys are needed.'}
      </p>
      <div className="form-field">
        <label htmlFor="vault-password">
          {mode === 'save' && exists ? 'Current vault password' : 'Vault password'}
        </label>
        <input
          id="vault-password"
          type="password"
          autoComplete="off"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>
      {mode === 'save' && (
        <>
          {exists && (
            <div className="form-field">
              <label htmlFor="vault-new-password">New vault password</label>
              <input
                id="vault-new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
            </div>
          )}
          <div className="form-field">
            <label htmlFor="vault-confirmation">Confirm vault password</label>
            <input
              id="vault-confirmation"
              type="password"
              autoComplete="off"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </div>
          {exists === false && (
            <div className="form-field">
              <label htmlFor="vault-key-password">Global SSH private key passphrase</label>
              <input
                id="vault-key-password"
                type="password"
                autoComplete="off"
                value={sshKeyPassword}
                onChange={(event) => setSshKeyPassword(event.target.value)}
              />
              <p className="muted">
                Leave blank to preserve the saved passphrase. The private key stays in the global SSH configuration.
              </p>
            </div>
          )}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </Dialog>
  );
}
