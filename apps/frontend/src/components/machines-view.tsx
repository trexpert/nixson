import { useMemo, useState } from 'react';
import { IconButton } from './icon-button';
import { MaterialIcon } from './material-icon';

export type MachineSummary = {
  name: string;
  title?: string;
  hostname?: string;
  template?: string;
  'mod-harden'?: { allowedPorts?: Array<{ protocol: string; port: number }> };
  'mod-openssh'?: { port?: number };
};

type Props = {
  machines: MachineSummary[];
  onAdd: () => void;
  onSelect: (name: string) => void;
  onSelectTemplate: (name: string) => void;
  onCopy: (machine: MachineSummary) => Promise<void>;
  onDelete: (name: string) => void;
  disabled?: boolean;
};

function portsFor(machine: MachineSummary) {
  const ports = machine['mod-harden']?.allowedPorts?.map((port) => `${port.port}/${port.protocol}`) ?? [];
  if (machine['mod-openssh']?.port) ports.unshift(`${machine['mod-openssh'].port}/ssh`);
  return ports;
}

export function MachinesView({
  machines,
  onAdd,
  onSelect,
  onSelectTemplate,
  onCopy,
  onDelete,
  disabled = false,
}: Props) {
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState('');
  const copyUnavailable = !window.isSecureContext || !navigator.clipboard;
  const copyTitle = copyUnavailable ? 'Copying requires a secure context (HTTPS)' : 'Copy JSON';
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? machines.filter((machine) =>
          [machine.name, machine.title, machine.hostname, machine.template, ...portsFor(machine)]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(needle))
        )
      : machines;
  }, [machines, query]);

  return (
    <section className="machines-card">
      <div className="section-heading">
        <div>
          <h2>Inventory machines</h2>
          <p>
            {machines.length} {machines.length === 1 ? 'machine' : 'machines'} in the inventory
          </p>
        </div>
        <button
          className="primary add-button"
          onClick={onAdd}
          disabled={disabled}
          title={disabled ? 'Deployment in progress' : undefined}
        >
          <MaterialIcon name="add" /> Add machine
        </button>
      </div>
      <div className="machine-search">
        <MaterialIcon name="search" />
        <label className="visually-hidden" htmlFor="machine-search">
          Search machines
        </label>
        <input
          id="machine-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search title, hostname, template or ports…"
        />
      </div>
      {filtered.length ? (
        <div className="table-wrap">
          <table className="machines-table">
            <thead>
              <tr>
                <th>Machine</th>
                <th>Hostname</th>
                <th>Template</th>
                <th>Ports</th>
                <th className="actions-column">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((machine) => (
                <tr key={machine.name} onClick={() => onSelect(machine.name)}>
                  <td data-label="Machine">
                    <button
                      className="machine-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(machine.name);
                      }}
                    >
                      {machine.name}
                    </button>
                  </td>
                  <td data-label="Hostname">{machine.hostname || '—'}</td>
                  <td data-label="Template">
                    {machine.template ? (
                      <button
                        className="template-badge template-link"
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectTemplate(machine.template!);
                        }}
                      >
                        {machine.template}
                      </button>
                    ) : (
                      <span className="template-badge">Unassigned</span>
                    )}
                  </td>
                  <td data-label="Ports">
                    <span className="ports">{portsFor(machine).join(', ') || '—'}</span>
                  </td>
                  <td data-label="Actions">
                    <div className="row-actions">
                      <IconButton
                        aria-label={`Copy ${machine.name} JSON`}
                        title={copied === machine.name ? 'Copied' : copyTitle}
                        disabled={copyUnavailable}
                        onClick={(event) => {
                          event.stopPropagation();
                          onCopy(machine)
                            .then(() => setCopied(machine.name))
                            .catch(() => {});
                        }}
                      >
                        <MaterialIcon name="content_copy" />
                      </IconButton>
                      <IconButton
                        aria-label={`Edit ${machine.name}`}
                        title={disabled ? 'Deployment in progress' : 'Edit'}
                        disabled={disabled}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelect(machine.name);
                        }}
                      >
                        <MaterialIcon name="edit" />
                      </IconButton>
                      <IconButton
                        danger
                        aria-label={`Delete ${machine.name}`}
                        title={disabled ? 'Deployment in progress' : 'Delete'}
                        disabled={disabled}
                        onClick={(event) => {
                          event.stopPropagation();
                          onDelete(machine.name);
                        }}
                      >
                        <MaterialIcon name="delete" />
                      </IconButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-state">
          <strong>{machines.length ? 'No matching machines' : 'No machines yet'}</strong>
          <p>{machines.length ? 'Try a different search.' : 'Add a machine to start building your inventory.'}</p>
        </div>
      )}
    </section>
  );
}
