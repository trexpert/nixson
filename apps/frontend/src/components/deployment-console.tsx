import { useEffect, useRef, useState } from 'react';
import { Dialog } from './dialog';

export type DeploymentOperation = {
  id: string;
  machine: string;
  action: 'anywhere' | 'rebuild' | 'check';
  state: 'running' | 'waiting-for-host-key' | 'succeeded' | 'failed';
  results?: Array<{ machine: string; state: string; error: string | null }>;
  installed?: boolean;
  managementConnection?: string;
  error: string | null;
  failureReason: 'permission-denied' | null;
  secretRequired: boolean;
  secretKind: 'luks' | 'sudo' | 'ssh-key' | null;
};

type Props = {
  operation: DeploymentOperation;
  logs: Array<{ stream: 'stdout' | 'stderr'; text: string }>;
  onSecret: (password: string) => Promise<void>;
};

export function DeploymentConsole({ operation, logs, onSecret }: Props) {
  const [open, setOpen] = useState(operation.action !== 'check');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [dismissedFailure, setDismissedFailure] = useState<string | null>(null);
  const consoleRef = useRef<HTMLPreElement>(null);
  const passwordPurpose =
    operation.secretKind === 'luks'
      ? 'LUKS password'
      : operation.secretKind === 'ssh-key'
        ? 'SSH key passphrase'
        : 'sudo password';

  useEffect(() => {
    const consoleElement = consoleRef.current;
    if (consoleElement) consoleElement.scrollTop = consoleElement.scrollHeight;
  }, [logs, open]);

  async function submit() {
    const submitted = password;
    setPassword('');
    setError('');
    try {
      await onSecret(submitted);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Password submission failed');
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        View {operation.action} console · {operation.machine}
      </button>
      <Dialog
        open={open && operation.state !== 'waiting-for-host-key'}
        title={`${operation.action} · ${operation.machine}`}
        className="deployment-console-dialog"
        submitLabel="Close"
        showCancel={false}
        onClose={() => setOpen(false)}
        onSubmit={() => setOpen(false)}
      >
        <section aria-live="polite">
          <p>{operation.state}</p>
          {operation.results && (
            <ul>
              {operation.results.map((result) => (
                <li key={result.machine}>
                  {result.machine}: {result.state}
                  {result.error ? ` · ${result.error}` : ''}
                </li>
              ))}
            </ul>
          )}
          {operation.installed && (
            <p>System deployed. Management connection: {operation.managementConnection || 'checking…'}</p>
          )}
          <pre className="deployment-console" ref={consoleRef}>
            {logs.map((log, index) => (
              <span key={index}>{log.text}</span>
            ))}
          </pre>
          {operation.error && operation.failureReason !== 'permission-denied' && (
            <p className="error">{operation.error}</p>
          )}
        </section>
      </Dialog>
      <Dialog
        open={operation.state === 'running' && operation.secretRequired}
        title={`${passwordPurpose[0].toUpperCase()}${passwordPurpose.slice(1)} required`}
        submitLabel="Submit password"
        submitDisabled={!password}
        dismissible={false}
        onClose={() => {}}
        onSubmit={submit}
      >
        <p>
          Enter the {passwordPurpose} to continue deploying {operation.machine}.
        </p>
        <div className="form-field">
          <label htmlFor="deployment-password">{passwordPurpose[0].toUpperCase() + passwordPurpose.slice(1)}</label>
          <input
            id="deployment-password"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        {error && <p className="error">{error}</p>}
      </Dialog>
      <Dialog
        open={operation.failureReason === 'permission-denied' && dismissedFailure !== operation.id}
        title="Remote access denied"
        submitLabel="Close"
        showCancel={false}
        onClose={() => setDismissedFailure(operation.id)}
        onSubmit={() => setDismissedFailure(operation.id)}
      >
        <p>
          NixOS Anywhere was stopped because the remote target denied access. Check the target user and SSH credentials
          before trying again.
        </p>
      </Dialog>
    </>
  );
}
