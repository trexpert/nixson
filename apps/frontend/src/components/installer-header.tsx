import { useEffect, useRef, useState } from 'react';
import { VaultDialog } from './vault-dialog';
import { Dialog } from './dialog';
import { Logo } from './logo';
import { api, downloadInstaller, type RepositoryStatus } from '../api';

type Job = {
  id: string;
  action: 'upgrade' | 'iso';
  state: 'running' | 'succeeded' | 'failed';
  error: string | null;
  output: string;
};

type Props = {
  disabled?: boolean;
  onVaultSaved: () => Promise<void>;
  repository: RepositoryStatus | null;
  onError: (message: string) => void;
  onMessage: (message: string) => void;
};

export function InstallerHeader({ repository, onError, onMessage, disabled, onVaultSaved }: Props) {
  const [vaultOpen, setVaultOpen] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const consoleRef = useRef<HTMLPreElement>(null);
  const autoDownload = useRef<string | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [pending, setPending] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const busy = pending || downloading || job?.state === 'running' || repository?.operation !== 'idle';
  const ready = repository?.enabled && !['initializing', 'waiting-for-host-key', 'failed'].includes(repository.state);
  const standaloneTitle =
    repository && !repository.enabled ? 'Set NIX_REPOSITORY to configure a managed repository.' : undefined;

  useEffect(() => {
    if (!repository?.enabled) return;
    let stopped = false;
    const poll = async () => {
      try {
        const next = await api<Job | null>('/repository/installer');
        if (!stopped) setJob(next);
      } catch (error) {
        if (!stopped) onError(error instanceof Error ? error.message : 'Could not read installer status');
      }
    };
    void poll();
    const timer = window.setInterval(poll, 2000);

    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [repository?.enabled, onError]);

  useEffect(() => {
    const element = consoleRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [job?.output, consoleOpen]);

  async function start(action: Job['action']) {
    setConsoleOpen(true);
    setJob(null);
    setPending(true);
    onError('');
    onMessage('');
    try {
      const next = await api<Job>('/repository/installer', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      autoDownload.current = action === 'iso' ? next.id : null;
      setJob(next);
    } catch (error) {
      setConsoleOpen(false);
      onError(error instanceof Error ? error.message : 'Installer operation failed');
    } finally {
      setPending(false);
    }
  }

  async function download() {
    setDownloading(true);
    try {
      await downloadInstaller();
    } catch (error) {
      onError(error instanceof Error ? error.message : 'ISO download failed');
    } finally {
      setDownloading(false);
    }
  }

  useEffect(() => {
    if (job?.state === 'succeeded' && job.action === 'iso' && autoDownload.current === job.id) {
      autoDownload.current = null;
      void download();
    }
  }, [job?.id, job?.state, job?.action]);

  const status = downloading
    ? 'Downloading ISO…'
    : job?.state === 'running'
      ? job.action === 'upgrade'
        ? 'Upgrading flake inputs…'
        : 'Building installer ISO…'
      : job?.state === 'failed'
        ? job.error
        : job?.state === 'succeeded'
          ? job.action === 'upgrade'
            ? 'Flake inputs upgraded and pushed'
            : 'Installer ISO ready'
          : null;

  return (
    <header className="installer-header" aria-label="Installer actions">
      <Logo showTitle alignment="right" />
      <div role="status" className={status ? undefined : 'visually-hidden'}>
        {status}
      </div>
      <div className="installer-actions">
        <button disabled={disabled} onClick={() => setVaultOpen(true)}>
          Vault Config
        </button>
        <button disabled={!ready || busy} title={standaloneTitle} onClick={() => start('upgrade')}>
          Upgrade
        </button>
        <button disabled={!ready || busy} title={standaloneTitle} onClick={() => start('iso')}>
          Download new ISO
        </button>
        {job?.action === 'iso' && job.state === 'succeeded' && (
          <button className="primary" disabled={downloading} onClick={download}>
            Download ISO
          </button>
        )}
        {job && <button onClick={() => setConsoleOpen(true)}>View console</button>}
      </div>
      {vaultOpen && <VaultDialog mode="save" onClose={() => setVaultOpen(false)} onSaved={onVaultSaved} />}
      <Dialog
        open={consoleOpen}
        title={job?.action === 'upgrade' ? 'Upgrade console' : 'Installer console'}
        className="deployment-console-dialog"
        submitLabel="Close"
        showCancel={false}
        onClose={() => setConsoleOpen(false)}
        onSubmit={() => setConsoleOpen(false)}
      >
        <p role="status">{pending ? 'Starting…' : job?.state}</p>
        <pre className="deployment-console" ref={consoleRef} aria-label="Installer command output">
          {job?.output || 'Waiting for command output…'}
        </pre>
        {job?.error && <p className="error">{job.error}</p>}
      </Dialog>
    </header>
  );
}
