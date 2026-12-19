import { useMemo, useState } from 'react';
import { Dialog } from './dialog';
import { IconButton } from './icon-button';
import { MaterialIcon } from './material-icon';

type PubkeysViewProps = {
  pubkeys: Record<string, string>;
  onSave: (pubkeys: Record<string, string>) => Promise<void>;
  disabled?: boolean;
};

function keyName(pubkey: string) {
  const parts = pubkey.trim().split(/\s+/);
  return parts.length > 2 ? parts.slice(2).join(' ') : '';
}

export function PubkeysView({ pubkeys, onSave, disabled = false }: PubkeysViewProps) {
  const [query, setQuery] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [pubkey, setPubkey] = useState('');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingName, setEditingName] = useState<string | null>(null);

  function openDialog(entryName?: string) {
    setEditingName(entryName ?? null);
    setPubkey(entryName ? pubkeys[entryName] : '');
    setName(entryName ?? '');
    setDialogOpen(true);
  }

  function updatePubkey(next: string) {
    setPubkey(next);
    setName((current) => (current === '' || current === keyName(pubkey) ? keyName(next) : current));
  }

  async function save() {
    const trimmedName = name.trim();
    const trimmedKey = pubkey.trim();
    if (!trimmedName || !trimmedKey) return;
    setSaving(true);
    try {
      const next = { ...pubkeys };
      if (editingName && editingName !== trimmedName) delete next[editingName];
      next[trimmedName] = trimmedKey;
      await onSave(next);
      setDialogOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function remove(entryName: string) {
    if (!confirm(`Delete public key “${entryName}”?`)) return;
    const next = { ...pubkeys };
    delete next[entryName];
    await onSave(next);
  }

  const entries = useMemo(
    () => Object.entries(pubkeys).sort(([left], [right]) => left.localeCompare(right)),
    [pubkeys]
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? entries.filter(([entryName, key]) => [entryName, key].some((value) => value.toLowerCase().includes(needle)))
      : entries;
  }, [entries, query]);

  return (
    <section className="pubkeys-card">
      <div className="section-heading">
        <div>
          <h2>Authorized keys</h2>
          <p>
            {entries.length} {entries.length === 1 ? 'key' : 'keys'} in the inventory
          </p>
        </div>
        <button
          className="primary add-button"
          onClick={() => openDialog()}
          disabled={disabled}
          title={disabled ? 'Deployment in progress' : undefined}
        >
          <MaterialIcon name="add" /> Add key
        </button>
      </div>

      <div className="machine-search">
        <MaterialIcon name="search" />
        <label className="visually-hidden" htmlFor="pubkey-search">
          Search public keys
        </label>
        <input
          id="pubkey-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search names or public keys…"
        />
      </div>

      {filtered.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Public key</th>
                <th className="actions-column">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(([entryName, key]) => (
                <tr key={entryName}>
                  <td data-label="Name">
                    <span className="key-name">{entryName}</span>
                  </td>
                  <td data-label="Public key">
                    <code>{key}</code>
                  </td>
                  <td className="row-actions" data-label="Actions">
                    <IconButton
                      onClick={() => openDialog(entryName)}
                      aria-label={`Edit ${entryName}`}
                      title={disabled ? 'Deployment in progress' : 'Edit key'}
                      disabled={disabled}
                    >
                      <MaterialIcon name="edit" />
                    </IconButton>
                    <IconButton
                      danger
                      onClick={() => remove(entryName).catch(() => {})}
                      aria-label={`Delete ${entryName}`}
                      title={disabled ? 'Deployment in progress' : 'Delete key'}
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
          <strong>{entries.length ? 'No matching public keys' : 'No public keys yet'}</strong>
          <p>{entries.length ? 'Try a different search.' : 'Add a key to make it available to your inventory.'}</p>
        </div>
      )}

      <Dialog
        open={dialogOpen}
        title={editingName ? 'Edit public key' : 'Add public key'}
        submitLabel={saving ? 'Saving…' : 'Save'}
        submitDisabled={disabled || saving || !name.trim() || !pubkey.trim()}
        submitDisabledTitle={disabled ? 'Deployment in progress' : undefined}
        onClose={() => setDialogOpen(false)}
        onSubmit={save}
      >
        <div className="form-field">
          <label htmlFor="pubkey">Public key</label>
          <textarea
            id="pubkey"
            className="pubkey-input"
            value={pubkey}
            onChange={(event) => updatePubkey(event.target.value)}
            placeholder="ssh-ed25519 AAAA… user@host"
            autoFocus
            required
          />
          <span className="field-hint">Paste the complete public key, including its optional name.</span>
        </div>
        <div className="form-field">
          <label htmlFor="key-name">Name</label>
          <input
            id="key-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="user@host"
            required
          />
          <span className="field-hint">Filled automatically when the key includes a name.</span>
        </div>
      </Dialog>
    </section>
  );
}
