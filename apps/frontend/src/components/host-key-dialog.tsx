import { useEffect, useRef } from 'react';
import type { HostKeyRequest } from '../api';
import { IconButton } from './icon-button';

type Props = {
  request: HostKeyRequest | null;
  busy: boolean;
  error: string;
  onApprove: () => void;
  onDecline: () => void;
};

export function HostKeyDialog({ request, busy, error, onApprove, onDecline }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (request && dialog && !dialog.open) dialog.showModal();
    if (!request && dialog?.open) dialog.close();
  }, [request]);

  if (!request) return null;
  const changed = request.kind === 'changed';

  return (
    <dialog
      ref={ref}
      className="dialog host-key-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onDecline();
      }}
      onClick={(event) => {
        if (event.target === ref.current && !busy) onDecline();
      }}
    >
      <div className="dialog-heading">
        <h2>{changed ? 'SSH host key changed' : 'Unknown SSH host'}</h2>
        <IconButton onClick={onDecline} disabled={busy} aria-label="Decline and close">
          <span aria-hidden="true">×</span>
        </IconButton>
      </div>
      <div className="dialog-body host-key-body">
        <p className={changed ? 'host-key-warning' : undefined}>
          {changed
            ? 'Warning: this change can indicate server impersonation or a man-in-the-middle attack. Do not approve until both fingerprints have been verified.'
            : 'Verify this fingerprint through a trusted, independent channel before approving it.'}
        </p>
        <dl>
          <dt>Operation</dt>
          <dd>
            {request.operation.kind} · {request.operation.action}
            {request.operation.id ? ` · ${request.operation.id}` : ''}
          </dd>
          <dt>Host</dt>
          <dd>
            {request.host}:{request.port}
          </dd>
          <dt>Key type</dt>
          <dd>{request.keyType}</dd>
          {request.oldFingerprints.map((value) => (
            <div key={value} className="host-key-old">
              <dt>Old fingerprint</dt>
              <dd>
                <code>{value}</code>
              </dd>
            </div>
          ))}
          <dt>New fingerprint</dt>
          <dd>
            <code>{request.newFingerprint}</code>
          </dd>
          <dt>Expires</dt>
          <dd>{new Date(request.expiresAt).toLocaleString()}</dd>
        </dl>
        {error && <p className="host-key-error">{error}</p>}
      </div>
      <div className="dialog-actions">
        <button onClick={onDecline} disabled={busy}>
          Decline
        </button>
        <button className="primary" onClick={onApprove} disabled={busy}>
          Approve and update known hosts
        </button>
      </div>
    </dialog>
  );
}
