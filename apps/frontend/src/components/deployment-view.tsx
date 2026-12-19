import { useEffect, useState } from 'react';
import { api, apiEventSource, type HostKeyRequest, type RepositoryStatus } from '../api';
import { Dialog } from './dialog';
import { IconButton } from './icon-button';
import { DeploymentConsole, type DeploymentOperation } from './deployment-console';
import { VaultDialog } from './vault-dialog';
import { MaterialIcon } from './material-icon';
import { DeploymentVersion } from './deployment-version';

export type Deployment = {
  machine: string;
  target: string;
  sudo: boolean;
  askSudoPassword: boolean;
  customWireguard?: string | null;
  wireguard?: object;
  deployedSystem?: { nixpkgsRevision?: string; deployedAt?: string; checkedAt?: string };
  rebuildConnection?: 'auto' | 'custom' | 'generated';
};

type DeploymentViewProps = {
  deployments: Deployment[];
  machineFilter?: string;
  templateFilter?: string;
  machines: { name: string; template?: string }[];
  onSelectMachine: (name: string) => void;
  onSave: (deployments: Deployment[], vaultPassword?: string) => Promise<void>;
  onInventoryChanged: () => Promise<void>;
  disabled?: boolean;
  repository: RepositoryStatus | null;
  onOperationChange: (operation: DeploymentOperation | null) => void;
  onHostKeyRequest: (request: HostKeyRequest) => void;
};

function parseTarget(target: string) {
  const match = /^([^@]+)@([^:]+):(\d+)$/.exec(target);
  return match ? { user: match[1], host: match[2], port: match[3] } : { user: '', host: '', port: '22' };
}

export function deploymentRepositoryReady(repository: RepositoryStatus | null) {
  return true;
}

export function DeploymentView({
  deployments,
  machineFilter,
  templateFilter,
  machines,
  onSelectMachine,
  onSave,
  onInventoryChanged,
  disabled = false,
  repository,
  onOperationChange,
  onHostKeyRequest,
}: DeploymentViewProps) {
  const visibleDeployments = deployments
    .map((deployment, index) => ({ deployment, index }))
    .filter(
      ({ deployment }) =>
        (!machineFilter || deployment.machine === machineFilter) &&
        (!templateFilter ||
          machines.some((machine) => machine.name === deployment.machine && machine.template === templateFilter))
    )
    .sort(
      (a, b) =>
        a.deployment.machine.localeCompare(b.deployment.machine) ||
        a.deployment.target.localeCompare(b.deployment.target)
    );
  const [vault, setVault] = useState<{
    deployment: Deployment;
    machines?: string[];
    mode: 'deploy';
    action?: 'anywhere' | 'rebuild' | 'check';
  } | null>(null);
  const [pendingSave, setPendingSave] = useState<Deployment[] | null>(null);
  const [revision, setRevision] = useState<string | null>(null);
  const [selectedMachines, setSelectedMachines] = useState<string[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [machine, setMachine] = useState('');
  const [user, setUser] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [saving, setSaving] = useState(false);
  const [customWireguard, setCustomWireguard] = useState('');
  const [customWireguardEnabled, setCustomWireguardEnabled] = useState(false);
  const [rebuildConnection, setRebuildConnection] = useState<'auto' | 'custom' | 'generated'>('auto');
  const [sudo, setSudo] = useState(false);
  const [askSudoPassword, setAskSudoPassword] = useState(false);
  const [operation, setOperation] = useState<DeploymentOperation | null>(null);
  const [logs, setLogs] = useState<Array<{ stream: 'stdout' | 'stderr'; text: string }>>([]);
  const [anywhereSelection, setAnywhereSelection] = useState<{
    deployment: Deployment;
    machines: string[];
  } | null>(null);
  const [wipeConfirmation, setWipeConfirmation] = useState('');
  const [startingAnywhere, setStartingAnywhere] = useState(false);
  const selectedVisibleMachines = [
    ...new Set(
      visibleDeployments
        .filter(({ deployment }) => selectedMachines.includes(deployment.machine))
        .map(({ deployment }) => deployment.machine)
    ),
  ];

  useEffect(() => {
    api<{ revision: string | null }>('/deployment/revision')
      .then(({ revision }) => setRevision(revision))
      .catch(() => setRevision(null));
  }, [deployments, repository]);

  useEffect(() => {
    api<DeploymentOperation | null>('/deployment/operation')
      .then((current) => {
        if (!current || !['running', 'waiting-for-host-key'].includes(current.state)) return;
        setOperation(current);
        onOperationChange(current);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!operation || !['running', 'waiting-for-host-key'].includes(operation.state)) return;
    const events = apiEventSource(`/deployment/operation/${encodeURIComponent(operation.id)}/events`);
    events.addEventListener('log', (event) => {
      const data = JSON.parse((event as MessageEvent).data);
      setLogs((current) => [...current, data]);
    });
    events.addEventListener('host-key-approval-required', (event) => {
      onHostKeyRequest(JSON.parse((event as MessageEvent).data));
    });
    for (const name of ['status', 'password-required', 'complete']) {
      events.addEventListener(name, (event) => {
        if (name === 'password-required') {
          const { kind } = JSON.parse((event as MessageEvent).data);
          setOperation((current) => (current ? { ...current, secretRequired: true, secretKind: kind } : current));
          return;
        }
        const next = JSON.parse((event as MessageEvent).data);
        setOperation(next);
        onOperationChange(next);
        if (name === 'complete') {
          events.close();
          void onInventoryChanged();
        }
      });
    }
    return () => events.close();
  }, [operation?.id]);

  async function start(
    action: 'anywhere' | 'rebuild' | 'check',
    deployment: Deployment,
    credentials: { vaultPassword: string },
    machines?: string[]
  ) {
    if (action === 'rebuild' && !machines) {
      if (!confirm(`Rebuild ${deployment.machine}?`)) return;
    }
    const { id } = await api<{ id: string }>(
      machines ? `/deployment/${action}` : `/deployment/${encodeURIComponent(deployment.machine)}/${action}`,
      {
        method: 'POST',
        body: JSON.stringify({ ...credentials, ...(machines ? { machines } : {}) }),
      }
    );
    const next: DeploymentOperation = {
      id,
      machine: machines ? machines.join(', ') : deployment.machine,
      action,
      state: 'running',
      error: null,
      failureReason: null,
      secretRequired: false,
      secretKind: null,
    };
    setVault(null);
    if (machines) setSelectedMachines([]);
    setLogs([]);
    setOperation(next);
    onOperationChange(next);
  }

  function confirmAnywhere(deployment: Deployment, machines = [deployment.machine]) {
    setWipeConfirmation('');
    setAnywhereSelection({ deployment, machines });
  }

  async function startAnywhere() {
    if (!anywhereSelection || wipeConfirmation !== `WIPE ${anywhereSelection.machines.join(', ')}`) return;
    setStartingAnywhere(true);
    try {
      setVault({ ...anywhereSelection, mode: 'deploy', action: 'anywhere' });
      setAnywhereSelection(null);
    } finally {
      setStartingAnywhere(false);
    }
  }

  function openDialog(index?: number) {
    const deployment = index === undefined ? undefined : deployments[index];
    const target = parseTarget(deployment?.target ?? '');
    setEditingIndex(index ?? null);
    setMachine(deployment?.machine ?? machineFilter ?? '');
    setUser(target.user);
    setHost(target.host);
    setPort(target.port);
    setSudo(deployment?.sudo ?? false);
    setAskSudoPassword(deployment?.askSudoPassword ?? false);
    setCustomWireguard('');
    setRebuildConnection(deployment?.rebuildConnection ?? 'auto');
    setCustomWireguardEnabled(Boolean(deployment?.customWireguard));
    setDialogOpen(true);
  }

  async function save() {
    if (!machine || !user.trim() || !host.trim() || !port) return;
    setSaving(true);
    try {
      const deployment = {
        machine,
        target: `${user.trim()}@${host.trim()}:${port}`,
        sudo,
        askSudoPassword,
        rebuildConnection,
        customWireguard: !customWireguardEnabled
          ? null
          : customWireguard.trim() || (editingIndex === null ? undefined : deployments[editingIndex].customWireguard),
      };
      const next = [...deployments];
      if (editingIndex === null) next.push(deployment);
      else next[editingIndex] = deployment;
      await saveTargets(next);
      setCustomWireguard('');
      setDialogOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function saveTargets(next: Deployment[]) {
    if ([...deployments, ...next].some((entry) => entry.wireguard || entry.customWireguard)) {
      setPendingSave(next);
    } else {
      await onSave(next);
    }
  }

  async function remove(index: number) {
    const deployment = deployments[index];
    if (!confirm(`Delete deployment to “${deployment.target}”?`)) return;
    await saveTargets(deployments.filter((_, entryIndex) => entryIndex !== index));
  }

  return (
    <section className="pubkeys-card">
      <div className="section-heading">
        <div>
          <h2>Deployment targets</h2>
          <p>
            {visibleDeployments.length} {visibleDeployments.length === 1 ? 'deployment' : 'deployments'}{' '}
            {templateFilter
              ? `using template ${templateFilter}`
              : machineFilter
                ? `for ${machineFilter}`
                : 'in the inventory'}
          </p>
        </div>
        <button
          className="primary add-button"
          onClick={() => openDialog()}
          disabled={disabled}
          title={disabled ? 'Deployment in progress' : undefined}
        >
          <MaterialIcon name="add" /> Add deployment
        </button>
      </div>

      {visibleDeployments.length > 0 && (
        <div className="inline">
          <button
            disabled={
              disabled || !visibleDeployments.some(({ deployment }) => selectedMachines.includes(deployment.machine))
            }
            onClick={() => {
              const selected = visibleDeployments.filter(({ deployment }) =>
                selectedMachines.includes(deployment.machine)
              );
              const machines = [...new Set(selected.map(({ deployment }) => deployment.machine))];
              confirmAnywhere(selected[0].deployment, machines);
            }}
          >
            Anywhere selected (
            {selectedVisibleMachines.length})
          </button>
          <button
            disabled={
              disabled || !visibleDeployments.some(({ deployment }) => selectedMachines.includes(deployment.machine))
            }
            onClick={() => {
              const selected = visibleDeployments.filter(({ deployment }) =>
                selectedMachines.includes(deployment.machine)
              );
              const machines = [...new Set(selected.map(({ deployment }) => deployment.machine))];
              if (!confirm(`Rebuild ALL ${machines.length} selected machines?\n${machines.join(', ')}`)) return;
              setVault({
                deployment: selected[0].deployment,
                machines,
                mode: 'deploy',
                action: 'rebuild',
              });
            }}
          >
            Rebuild selected (
            {visibleDeployments.filter(({ deployment }) => selectedMachines.includes(deployment.machine)).length})
          </button>
          <button
            disabled={
              disabled || !visibleDeployments.some(({ deployment }) => selectedMachines.includes(deployment.machine))
            }
            onClick={() => {
              const selected = visibleDeployments.filter(({ deployment }) =>
                selectedMachines.includes(deployment.machine)
              );
              setVault({
                deployment: selected[0].deployment,
                machines: [...new Set(selected.map(({ deployment }) => deployment.machine))],
                mode: 'deploy',
                action: 'check',
              });
            }}
          >
            Check selected versions
          </button>
        </div>
      )}
      {visibleDeployments.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="deployment-select-column">
                  <input
                    type="checkbox"
                    aria-label="Select all visible deployments"
                    disabled={disabled}
                    checked={visibleDeployments.every(({ deployment }) =>
                      selectedMachines.includes(deployment.machine)
                    )}
                    onChange={(event) =>
                      setSelectedMachines(
                        event.target.checked
                          ? [...new Set(visibleDeployments.map(({ deployment }) => deployment.machine))]
                          : []
                      )
                    }
                  />
                </th>
                <th>Machine</th>
                <th>Remote target</th>
                <th>Deployment</th>
                <th className="actions-column">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleDeployments.map(({ deployment, index }) => (
                <tr key={`${deployment.machine}-${deployment.target}-${index}`}>
                  <td className="deployment-select-column" data-label="Select">
                    <input
                      type="checkbox"
                      aria-label={`Select ${deployment.machine} deployment`}
                      disabled={disabled}
                      checked={selectedMachines.includes(deployment.machine)}
                      onChange={(event) =>
                        setSelectedMachines((current) =>
                          event.target.checked
                            ? [...current, deployment.machine]
                            : current.filter((name) => name !== deployment.machine)
                        )
                      }
                    />
                  </td>
                  <td data-label="Machine">
                    <DeploymentVersion deployment={deployment} revision={revision} />
                    <button className="machine-link" onClick={() => onSelectMachine(deployment.machine)}>
                      {deployment.machine}
                    </button>
                  </td>
                  <td data-label="Remote target">
                    <code>{deployment.target}</code>
                  </td>
                  <td data-label="Deployment">
                    <div className="inline">
                      <button
                        title={disabled ? 'Deployment in progress' : undefined}
                        onClick={() => confirmAnywhere(deployment)}
                      >
                        Anywhere
                      </button>
                      <button
                        title={disabled ? 'Deployment in progress' : undefined}
                        onClick={() => setVault({ deployment, mode: 'deploy', action: 'rebuild' })}
                      >
                        Rebuild
                      </button>
                    </div>
                  </td>
                  <td className="row-actions" data-label="Actions">
                    <IconButton
                      onClick={() => openDialog(index)}
                      aria-label={`Edit ${deployment.machine} deployment`}
                      title={disabled ? 'Deployment in progress' : 'Edit deployment'}
                      disabled={disabled}
                    >
                      <MaterialIcon name="edit" />
                    </IconButton>
                    <IconButton
                      danger
                      onClick={() => remove(index).catch(() => {})}
                      aria-label={`Delete ${deployment.machine} deployment`}
                      title={disabled ? 'Deployment in progress' : 'Delete deployment'}
                      disabled={disabled}
                    >
                      <MaterialIcon name="delete" />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-state">
          <strong>No deployments yet</strong>
          <p>
            {templateFilter
              ? 'No deployment targets use this template. Assign the template to a machine and add a remote target.'
              : 'Add a remote target for one of your machines.'}
          </p>
        </div>
      )}

      {pendingSave && (
        <VaultDialog
          machine="deployment targets"
          mode="deploy"
          deployLabel="Save deployment targets"
          onClose={() => setPendingSave(null)}
          onDeploy={({ vaultPassword }) => onSave(pendingSave, vaultPassword)}
          onSaved={onInventoryChanged}
        />
      )}
      {vault && (
        <VaultDialog
          key={`${vault.mode}-${vault.deployment.machine}`}
          machine={vault.machines ? vault.machines.join(', ') : vault.deployment.machine}
          mode={vault.mode}
          deployLabel={vault.action === 'check' ? 'Check versions' : undefined}
          onClose={() => setVault(null)}
          onSaved={onInventoryChanged}
          onDeploy={(credentials) => start(vault.action!, vault.deployment, credentials, vault.machines)}
        />
      )}
      <Dialog
        open={dialogOpen}
        title={editingIndex === null ? 'Add deployment' : 'Edit deployment'}
        submitLabel={saving ? 'Saving…' : 'Save'}
        submitDisabled={
          disabled ||
          saving ||
          !machine ||
          !user.trim() ||
          !host.trim() ||
          !port ||
          Number(port) < 1 ||
          Number(port) > 65535 ||
          (customWireguardEnabled &&
            !customWireguard.trim() &&
            (editingIndex === null || !deployments[editingIndex].customWireguard))
        }
        submitDisabledTitle={disabled ? 'Deployment in progress' : undefined}
        onClose={() => setDialogOpen(false)}
        onSubmit={save}
      >
        <div className="form-field">
          <label htmlFor="deployment-machine">Machine</label>
          <select
            id="deployment-machine"
            value={machine}
            onChange={(event) => setMachine(event.target.value)}
            autoFocus
            required
          >
            <option value="">Select machine</option>
            {machines.map((entry) => (
              <option key={entry.name}>{entry.name}</option>
            ))}
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="deployment-user">User</label>
          <input
            id="deployment-user"
            value={user}
            autoComplete="username"
            onChange={(event) => setUser(event.target.value)}
            placeholder="root"
            required
          />
        </div>
        <div className="form-field">
          <label htmlFor="deployment-host">IP or host</label>
          <input
            id="deployment-host"
            value={host}
            onChange={(event) => setHost(event.target.value)}
            placeholder="192.0.2.1"
            required
          />
        </div>
        <div className="form-field">
          <label htmlFor="deployment-port">Port</label>
          <input
            id="deployment-port"
            type="number"
            min="1"
            max="65535"
            value={port}
            onChange={(event) => setPort(event.target.value)}
            required
          />
        </div>
        <label className="field-switch">
          <span className="switch">
            <input
              type="checkbox"
              checked={customWireguardEnabled}
              onChange={(event) => {
                setCustomWireguardEnabled(event.target.checked);
                if (!event.target.checked && rebuildConnection === 'custom') setRebuildConnection('auto');
              }}
            />
            <span className="switch-track">
              <span className="switch-thumb" />
            </span>
          </span>
          Custom WireGuard connection
        </label>
        {customWireguardEnabled && (
          <div className="field">
            <label htmlFor="deployment-wireguard">WireGuard configuration</label>
            <textarea
              id="deployment-wireguard"
              autoComplete="off"
              rows={8}
              value={customWireguard}
              placeholder={
                editingIndex !== null && deployments[editingIndex].customWireguard
                  ? '•••••••• (saved; leave blank to keep)'
                  : 'Paste WireGuard configuration'
              }
              onChange={(event) => setCustomWireguard(event.target.value)}
              aria-describedby="deployment-wireguard-help"
              required={editingIndex === null || !deployments[editingIndex].customWireguard}
            />
            <p id="deployment-wireguard-help" className="muted">
              Paste one [Interface] with PrivateKey and Address (optional MTU), and one [Peer] with PublicKey, Endpoint
              and AllowedIPs. PresharedKey and PersistentKeepalive are optional. Use specific destination networks;
              default routes, DNS and hooks are unsupported. Secrets stay outside Git. This independent connection
              starts before Anywhere and automatic/custom rebuilds. Turn off to remove the saved connection.
            </p>
          </div>
        )}
        <div className="form-field">
          <label htmlFor="deployment-rebuild-connection">Rebuild connection</label>
          <select
            id="deployment-rebuild-connection"
            value={rebuildConnection}
            onChange={(event) => setRebuildConnection(event.target.value as 'auto' | 'custom' | 'generated')}
          >
            <option value="auto">Automatic (existing behavior)</option>
            <option value="custom" disabled={!customWireguardEnabled}>
              Custom WireGuard — configured target
            </option>
            <option value="generated">Generated WireGuard client</option>
          </select>
          <p className="muted">
            Custom uses the target above without switching to the generated tunnel. Generated requires an installed
            WireGuard server. Anywhere always uses the configured target and custom connection when enabled.
          </p>
        </div>
        <label className="field-switch">
          <span className="switch">
            <input
              type="checkbox"
              checked={sudo}
              onChange={(event) => {
                setSudo(event.target.checked);
                if (!event.target.checked) setAskSudoPassword(false);
              }}
            />
            <span className="switch-track">
              <span className="switch-thumb" />
            </span>
          </span>
          Use sudo
        </label>
        <label className="field-switch">
          <span className="switch">
            <input
              type="checkbox"
              checked={askSudoPassword}
              disabled={!sudo}
              onChange={(event) => setAskSudoPassword(event.target.checked)}
            />
            <span className="switch-track">
              <span className="switch-thumb" />
            </span>
          </span>
          Ask for sudo password
        </label>
      </Dialog>
      <Dialog
        open={anywhereSelection !== null}
        title={anywhereSelection?.machines.length === 1 ? 'Wipe and deploy machine' : 'Wipe and deploy machines'}
        className="anywhere-confirmation-dialog"
        submitLabel={startingAnywhere ? 'Deploying…' : 'Wipe and deploy'}
        submitDanger
        dismissible={!startingAnywhere}
        submitDisabled={
          startingAnywhere || wipeConfirmation !== `WIPE ${anywhereSelection?.machines.join(', ') ?? ''}`
        }
        onClose={() => {
          if (!startingAnywhere) setAnywhereSelection(null);
        }}
        onSubmit={startAnywhere}
      >
        <div className="anywhere-warning">
          <MaterialIcon name="warning" />
          <div>
            <strong>This will wipe {anywhereSelection?.machines.join(', ')}.</strong>
            <p>
              All existing data on {anywhereSelection?.machines.length === 1 ? 'this machine' : 'these machines'} will be
              permanently erased before NixOS is deployed.
            </p>
          </div>
        </div>
        <div className="form-field">
          <label htmlFor="anywhere-wipe-confirmation">
            Enter <code>WIPE {anywhereSelection?.machines.join(', ')}</code> to continue
          </label>
          <input
            id="anywhere-wipe-confirmation"
            value={wipeConfirmation}
            onChange={(event) => setWipeConfirmation(event.target.value)}
            autoComplete="off"
            autoFocus
          />
        </div>
      </Dialog>
      {operation && (
        <DeploymentConsole
          key={operation.id}
          operation={operation}
          logs={logs}
          onSecret={async (password) => {
            await api<void>(`/deployment/operation/${operation.id}/secret`, {
              method: 'POST',
              body: JSON.stringify({ password }),
            });
          }}
        />
      )}
    </section>
  );
}
