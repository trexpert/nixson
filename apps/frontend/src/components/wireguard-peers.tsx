import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { VaultDialog } from './vault-dialog';
import { IconButton } from './icon-button';
import { MaterialIcon } from './material-icon';
import { WireGuardCredentials, type WireGuardCredentialsValue } from './wireguard-credentials';

type Peer = { id: string; name: string; ip: string; pubkey: string; revoked?: boolean };
type Settings = { endpoint: string; managementIPv4: string; sshUser: string; sshPort: number };
type View = {
  enabled: boolean;
  wireguard: (Settings & { managementPublicKey: string; userPeers?: Peer[] }) | null;
  peers: { ip: string; pubkey: string }[];
  state: string;
};
type Props = {
  machine: string;
  disabled: boolean;
  revision?: string;
  onChanged: () => Promise<void>;
  onClose?: () => void;
  onConfigure?: () => void;
};

export function WireGuardPeers({ machine, disabled, revision, onChanged, onClose, onConfigure }: Props) {
  const [view, setView] = useState<View | null>(null);
  const [settings, setSettings] = useState<Settings>({
    endpoint: '',
    managementIPv4: '',
    sshUser: 'root',
    sshPort: 22,
  });
  const [name, setName] = useState('');
  const [ip, setIp] = useState('');
  const [pending, setPending] = useState<{ action: string; body: object } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [credentials, setCredentials] = useState<WireGuardCredentialsValue | null>(null);
  const alive = useRef(true);
  const base = `/wireguard/${encodeURIComponent(machine)}`;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function refresh() {
    const next = await api<View>(base);
    if (!alive.current) return;
    setView(next);
    setSettings(next.wireguard || { endpoint: '', managementIPv4: '', sshUser: 'root', sshPort: 22 });
  }

  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, [machine, revision]);

  function mutate(action: string, body: object) {
    setPending({ action, body });
  }

  async function perform(vaultPassword: string) {
    if (!pending) return;
    const { action, body } = pending;
    if (busy || disabled) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<Partial<WireGuardCredentialsValue>>(`${base}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ ...body, vaultPassword }),
      });
      if (alive.current && result.privateKey && result.config)
        setCredentials({ privateKey: result.privateKey, config: result.config });
      await refresh();
      await onChanged();
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  function peerAction(action: string, peer: Peer) {
    if (!confirm(`${action} “${peer.name}”? Authorization changes take effect only after a successful deployment.`))
      return;
    void mutate(action, { id: peer.id });
  }

  return (
    <section className="wireguard-panel">
      <div className="section-heading">
        <h3>WireGuard · {machine}</h3>
        {onClose && (
          <button type="button" onClick={onClose} disabled={busy}>
            Close
          </button>
        )}
      </div>
      {onConfigure && (
        <button type="button" onClick={onConfigure} disabled={busy}>
          Open machine module settings
        </button>
      )}
      {disabled && (
        <p>Save machine changes before managing clients. Client changes are unavailable during deployment.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {view && !view.enabled && (
        <p>Add and enable the WireGuard module in machine settings, configure its port, then return here.</p>
      )}
      {view?.enabled && (
        <>
          <p>
            Status: {view.state}. Deploy to apply inventory changes. Renewal, revocation and removal take effect only
            after successful deployment.
          </p>
          {view.wireguard ? (
            <section className="wireguard-summary" aria-label="Management connection">
              <div className="section-heading">
                <h4>Management connection</h4>
                <IconButton
                  danger
                  aria-label="Forget WireGuard setup"
                  title="Forget WireGuard setup"
                  disabled={disabled || busy}
                  onClick={() => {
                    if (
                      confirm(
                        'Forget WireGuard setup? This disconnects the local tunnel and deletes stored keys and managed peers. ' +
                          'The remote server is unchanged. Set up again and reinstall through rescue with Anywhere to reconnect.'
                      )
                    )
                      void mutate('forget', {});
                  }}
                >
                  <MaterialIcon name="delete" />
                </IconButton>
              </div>
              <dl>
                <div>
                  <dt>Public endpoint</dt>
                  <dd>{view.wireguard.endpoint}</dd>
                </div>
                <div>
                  <dt>Nixson WireGuard IPv4</dt>
                  <dd>{view.wireguard.managementIPv4}</dd>
                </div>
                <div>
                  <dt>Installed SSH</dt>
                  <dd>
                    {view.wireguard.sshUser} · port {view.wireguard.sshPort}
                  </dd>
                </div>
              </dl>
              <p>Management settings are read-only. Forget setup to configure them again.</p>
              <p>Rebuild uses these installed SSH settings through WireGuard. The deployment target is rescue SSH.</p>
            </section>
          ) : (
            <fieldset disabled={disabled || busy}>
              <legend>Management connection</legend>
              <p>
                The deployment target is rescue SSH. Rebuild uses the installed SSH settings below through WireGuard.
              </p>
              <div className="form-field">
                <label htmlFor="wg-endpoint">Public endpoint (hostname or IP)</label>
                <input
                  id="wg-endpoint"
                  value={settings.endpoint}
                  onChange={(e) => setSettings({ ...settings, endpoint: e.target.value })}
                />
              </div>
              <div className="form-field">
                <label htmlFor="wg-management">Nixson WireGuard IPv4</label>
                <input
                  id="wg-management"
                  value={settings.managementIPv4}
                  onChange={(e) => setSettings({ ...settings, managementIPv4: e.target.value })}
                />
              </div>
              <p>
                The server WireGuard IPv4 is set automatically to .1 in Nixson’s /24 subnet when you save setup. The
                public endpoint is the server’s public hostname or IP, separate from these tunnel addresses.
              </p>
              <div className="form-field">
                <label htmlFor="wg-user">Installed SSH user</label>
                <input
                  id="wg-user"
                  value={settings.sshUser}
                  onChange={(e) => setSettings({ ...settings, sshUser: e.target.value })}
                />
              </div>
              <div className="form-field">
                <label htmlFor="wg-port">Installed SSH port</label>
                <input
                  id="wg-port"
                  type="number"
                  min="1"
                  max="65535"
                  value={settings.sshPort}
                  onChange={(e) => setSettings({ ...settings, sshPort: Number(e.target.value) })}
                />
              </div>
              <button type="button" onClick={() => mutate('setup', settings)}>
                Save WireGuard setup
              </button>
            </fieldset>
          )}
          {view.wireguard && (
            <>
              <p>
                Automatic Nixson peer: {view.wireguard.managementIPv4} (protected). Server and management keys are
                reused across reinstalls.
              </p>
              <ul>
                {view.peers
                  .filter(
                    (peer) =>
                      peer.pubkey !== view.wireguard?.managementPublicKey &&
                      !view.wireguard?.userPeers?.some((user) => user.pubkey === peer.pubkey)
                  )
                  .map((peer) => (
                    <li key={peer.pubkey}>Existing public-key peer: {peer.ip}. Edit in machine module settings.</li>
                  ))}
              </ul>
              <fieldset disabled={disabled || busy}>
                <legend>User peers</legend>
                {(view.wireguard.userPeers || []).map((peer) => (
                  <div key={peer.id} className="wireguard-peer">
                    <span>
                      {peer.name} · {peer.ip}
                      {peer.revoked ? ' · revoked in desired configuration' : ''}
                    </span>
                    <div className="inline">
                      {['renew', 'revoke', 'remove'].map((action) => (
                        <button type="button" key={action} onClick={() => peerAction(action, peer)}>
                          {action}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                <div className="form-field">
                  <label htmlFor="wg-peer-name">Peer name</label>
                  <input id="wg-peer-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="form-field">
                  <label htmlFor="wg-peer-ip">Peer IPv4</label>
                  <input id="wg-peer-ip" value={ip} onChange={(e) => setIp(e.target.value)} />
                </div>
                <button type="button" disabled={!name.trim() || !ip} onClick={() => mutate('add', { name, ip })}>
                  Add peer and show credentials once
                </button>
              </fieldset>
            </>
          )}
        </>
      )}
      {pending && (
        <VaultDialog
          machine={machine}
          mode="deploy"
          deployLabel="Save WireGuard changes"
          onClose={() => setPending(null)}
          onDeploy={({ vaultPassword }) => perform(vaultPassword)}
          onSaved={onChanged}
        />
      )}
      {credentials && <WireGuardCredentials value={credentials} onClose={() => setCredentials(null)} />}
    </section>
  );
}
