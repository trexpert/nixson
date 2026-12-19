import { useEffect, useRef, useState } from 'react';
import { api, type HostKeyRequest, type RepositoryOperationResponse, type RepositoryStatus } from '../api';
import applyIcon from '../icons/apply.svg';
import resetIcon from '../icons/reset.svg';
import syncIcon from '../icons/sync.svg';
import { Dialog } from './dialog';
import { IconButton } from './icon-button';

type RepositoryControlsProps = {
  repository: RepositoryStatus;
  onRepositoryChange: (status: RepositoryStatus) => void;
  onInventoryRefresh: () => Promise<void>;
  onHostKeyRequest: (request: HostKeyRequest) => void;
  onError: (message: string) => void;
  onMessage: (message: string) => void;
};

export function RepositoryControls({
  repository,
  onRepositoryChange,
  onInventoryRefresh,
  onHostKeyRequest,
  onError,
  onMessage,
}: RepositoryControlsProps) {
  const [applyOpen, setApplyOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);
  const busy = pending || repository.operation !== 'idle';
  const deploymentTitle = repository.operation === 'deploying' ? 'Deployment in progress' : undefined;
  const canUpdate = !busy && ['clean', 'behind', 'error', 'failed'].includes(repository.state);
  const canApply = !busy && (repository.inventoryChanges || repository.state === 'ahead');
  const canReset = !busy && ['dirty', 'ahead', 'diverged', 'conflicted'].includes(repository.state);

  useEffect(() => {
    if (!statusOpen) return;

    function closeStatus(event: PointerEvent) {
      if (!statusRef.current?.contains(event.target as Node)) setStatusOpen(false);
    }

    document.addEventListener('pointerdown', closeStatus);
    return () => document.removeEventListener('pointerdown', closeStatus);
  }, [statusOpen]);

  async function setAutomaticFlakeUpdates(enabled: boolean) {
    setPending(true);
    onError('');
    try {
      const next = await api<RepositoryStatus>('/repository/auto-update', {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
      onRepositoryChange(next);
      onMessage(`Automatic flake updates ${enabled ? 'enabled' : 'disabled'}. Apply to commit this setting.`);
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not save automatic flake update setting');
    } finally {
      setPending(false);
    }
  }

  async function perform(action: 'update' | 'apply' | 'reset', body: Record<string, unknown> = {}) {
    setPending(true);
    onError('');
    try {
      const next = await api<RepositoryOperationResponse>(`/repository/${action}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if ('hostKeyApprovalRequired' in next) {
        onHostKeyRequest(next.request);
        return;
      }
      onRepositoryChange(next);
      if (action !== 'apply') await onInventoryRefresh();
      if (action === 'apply') {
        setApplyOpen(false);
        setMessage('');
        onMessage(`Applied ${next.pushedCommit?.slice(0, 12) || 'inventory changes'}`);
      } else {
        setResetOpen(false);
        onMessage(action === 'update' ? 'Repository updated' : 'Repository reset');
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Repository operation failed');
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <section className="repository-controls" aria-label="Repository actions">
        <div className="repository-status" ref={statusRef}>
          <button
            className={`repository-state state-${repository.state}`}
            onClick={() => setStatusOpen((open) => !open)}
            aria-expanded={statusOpen}
            aria-controls="repository-status-flyout"
            aria-haspopup="true"
          >
            {repository.state}
          </button>
          {statusOpen && (
            <div id="repository-status-flyout" className="repository-status-flyout">
              <div className="repository-status-heading">
                <strong>Repository · {repository.branch || 'main'}</strong>
                <IconButton
                  disabled={!canUpdate}
                  onClick={() => perform('update')}
                  aria-label="Update repository"
                  title={deploymentTitle || 'Update repository'}
                >
                  <img src={syncIcon} alt="" />
                </IconButton>
              </div>
              <small>
                {repository.inventoryChanges
                  ? 'Inventory has unapplied changes.'
                  : repository.lastSuccessfulUpdate
                    ? `Last updated ${new Date(repository.lastSuccessfulUpdate).toLocaleString()}`
                    : 'Waiting for the first successful update.'}
              </small>
              <label className="user-checkbox">
                <input
                  type="checkbox"
                  checked={repository.automaticFlakeUpdates}
                  disabled={busy || ['initializing', 'waiting-for-host-key', 'failed'].includes(repository.state)}
                  onChange={(event) => setAutomaticFlakeUpdates(event.target.checked)}
                />
                Automatic flake updates
              </label>
              <small>
                Update flake inputs nightly at 03:00 UTC. Disable to keep the current locked kernel version. Manual
                upgrades remain available. Apply to commit this setting.
              </small>
              {repository.error && <small className="repository-error">{repository.error}</small>}
            </div>
          )}
        </div>
        <div className="repository-actions">
          <IconButton
            disabled={!canApply}
            onClick={() => setApplyOpen(true)}
            aria-label="Apply inventory changes"
            title={deploymentTitle || 'Apply inventory changes'}
          >
            <img src={applyIcon} alt="" />
          </IconButton>
          <IconButton
            disabled={!canReset}
            onClick={() => setResetOpen(true)}
            aria-label="Rollback repository"
            title={deploymentTitle || 'Rollback repository'}
          >
            <img src={resetIcon} alt="" />
          </IconButton>
        </div>
      </section>

      <Dialog
        open={applyOpen}
        title="Apply inventory changes"
        submitLabel="Commit and push"
        submitDisabled={busy || !message.trim()}
        submitDisabledTitle={deploymentTitle}
        onClose={() => setApplyOpen(false)}
        onSubmit={() => perform('apply', { message })}
      >
        <label htmlFor="commit-message">Commit message</label>
        <input
          id="commit-message"
          autoFocus
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder="Describe these inventory changes"
        />
        <p>This commits inventory changes and pushes them directly to origin/main.</p>
      </Dialog>

      <Dialog
        open={resetOpen}
        title="Rollback repository?"
        submitLabel="Discard and reset"
        submitDisabled={busy}
        submitDisabledTitle={deploymentTitle}
        onClose={() => setResetOpen(false)}
        onSubmit={() => perform('reset', { confirm: true })}
      >
        <p>All uncommitted inventory edits and unpushed local commits will be permanently lost.</p>
      </Dialog>
    </>
  );
}
