import { PasswordField } from './password-field';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { api } from '../api';
import { IconButton } from './icon-button';
import { MaterialIcon } from './material-icon';
import { SplitView } from './split-view';

type Json = Record<string, any>;
export type RememberedPasswords = Record<string, { password: string; hash: string }>;

type Props = {
  template: Json;
  inventoryName: string;
  pubkeys: Record<string, string>;
  onChange: (template: Json) => void;
  rememberedPasswords: RememberedPasswords;
  setRememberedPasswords: Dispatch<SetStateAction<RememberedPasswords>>;
  subject?: 'machine' | 'template';
  disabled?: boolean;
};

export function UserManagement({
  template,
  inventoryName,
  pubkeys,
  onChange,
  rememberedPasswords,
  setRememberedPasswords,
  subject = 'template',
  disabled = false,
}: Props) {
  const [editingName, setEditingName] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [draft, setDraftState] = useState<Json>({});
  const [passwordDraft, setPassword] = useState<string | null>(null);
  const [storeInVault, setStoreInVault] = useState(false);
  const [vaultPassword, setVaultPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const users: Record<string, Json> = template.users ?? {};
  const passwordKey = (user: string) => JSON.stringify([subject, inventoryName, user]);
  const remembered = editingName ? rememberedPasswords[passwordKey(editingName)] : undefined;
  const savedPassword =
    editingName && remembered && remembered.hash === users[editingName]?.hashedPassword ? remembered.password : '';
  const password = passwordDraft ?? savedPassword;

  function setUsers(next: Record<string, Json>) {
    onChange({ ...template, users: next });
  }

  function setDraft(next: Json) {
    setDraftState(next);
    if (editingName) setUsers({ ...users, [editingName]: next });
  }

  function setOptionalField(field: string, value: string) {
    const next = { ...draft };
    if (value) next[field] = value;
    else delete next[field];
    setDraft(next);
  }

  function openUser(currentName?: string) {
    setEditingName(currentName ?? null);
    setName(currentName ?? '');
    setDraftState(currentName ? { ...users[currentName] } : { isNormalUser: true });
    setPassword(null);
    setStoreInVault(false);
    setVaultPassword('');
    setSaveError('');
  }

  function closeUser() {
    setEditingName(null);
    setName('');
    setDraftState({});
    setPassword(null);
    setStoreInVault(false);
    setVaultPassword('');
    setSaveError('');
  }

  async function saveUser() {
    const trimmedName = name.trim();
    if (disabled || saving) return;
    if (storeInVault && (!password || !vaultPassword || !inventoryName)) return;
    if (!trimmedName || (trimmedName !== editingName && users[trimmedName])) return;
    const passwordNeedsSaving = password && (password !== savedPassword || storeInVault);
    if (!passwordNeedsSaving && trimmedName === editingName) return;
    setSaving(true);
    setSaveError('');
    try {
      const savedDraft = passwordNeedsSaving
        ? {
            ...draft,
            ...(await api<{ hashedPassword: string }>(storeInVault ? '/vault/save' : '/password-hash', {
              method: 'POST',
              body: JSON.stringify(
                storeInVault
                  ? { password: vaultPassword, userPassword: password, user: trimmedName, subject, name: inventoryName }
                  : { password }
              ),
            })),
          }
        : draft;
      const next = { ...users };
      if (editingName && editingName !== trimmedName) delete next[editingName];
      next[trimmedName] = savedDraft;
      setUsers(next);
      if (passwordNeedsSaving || (savedPassword && editingName !== trimmedName)) {
        setRememberedPasswords((current) => {
          const next = { ...current };
          if (editingName) delete next[passwordKey(editingName)];
          next[passwordKey(trimmedName)] = {
            password: passwordNeedsSaving ? password : savedPassword,
            hash: savedDraft.hashedPassword,
          };
          return next;
        });
      }
      setEditingName(trimmedName);
      setName(trimmedName);
      setDraftState({ ...savedDraft });
      if (passwordNeedsSaving) setPassword(null);
      setStoreInVault(false);
      setVaultPassword('');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not hash password');
    } finally {
      setSaving(false);
    }
  }

  function removeUser() {
    if (!editingName || disabled) return;
    setUsers(Object.fromEntries(Object.entries(users).filter(([key]) => key !== editingName)));
    setRememberedPasswords((current) => {
      const next = { ...current };
      delete next[passwordKey(editingName)];
      return next;
    });
    closeUser();
  }

  const duplicateName = Boolean(name.trim() && name.trim() !== editingName && users[name.trim()]);
  const selectedKeys: string[] = draft.authorizedKeys ?? [];

  return (
    <SplitView className="user-workspace">
      <div className="user-list" aria-label="Users">
        <button className="primary add-button" onClick={() => openUser()} disabled={disabled || saving}>
          <MaterialIcon name="add" /> Add user
        </button>
        {Object.keys(users).length ? (
          Object.entries(users).map(([currentName, user]) => (
            <button
              key={currentName}
              className={`user-list-item${editingName === currentName ? ' active' : ''}`}
              onClick={() => openUser(currentName)}
              disabled={disabled || saving}
            >
              <span className="user-list-icon">
                <MaterialIcon name="person" />
              </span>
              <span>
                <strong>{currentName}</strong>
                <small>
                  {user.description || (user.isSystemUser ? 'System user' : user.isNormalUser ? 'Normal user' : 'User')}
                </small>
              </span>
              <MaterialIcon name="chevron_right" />
            </button>
          ))
        ) : (
          <p className="user-empty">No users in this {subject} yet.</p>
        )}
      </div>

      <div className="user-config-panel">
        {name || Object.keys(draft).length ? (
          <>
            <div className="module-config-heading">
              <div>
                <span>{editingName ? 'User configuration' : 'New user'}</span>
                <h3>{editingName ?? 'Add user'}</h3>
              </div>
              {editingName && (
                <IconButton
                  danger
                  aria-label={`Delete ${editingName}`}
                  title={`Delete ${editingName}`}
                  onClick={removeUser}
                  disabled={disabled || saving}
                >
                  <MaterialIcon name="delete" />
                </IconButton>
              )}
            </div>

            <fieldset className="user-form" disabled={disabled || saving}>
              <div className="form-field">
                <label htmlFor="user-name">User name</label>
                <input
                  id="user-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onBlur={() => void saveUser()}
                  autoFocus
                  required
                />
                {duplicateName && (
                  <span className="field-hint field-hint-error">This user name is already in use.</span>
                )}
              </div>
              <div
                className="form-field"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) void saveUser();
                }}
              >
                <label htmlFor="user-password">Password</label>
                <PasswordField value={password} onChange={setPassword} key={editingName} />
                <label className="user-checkbox">
                  <input
                    type="checkbox"
                    checked={storeInVault}
                    disabled={!inventoryName}
                    onChange={(event) => setStoreInVault(event.target.checked)}
                  />
                  Store in vault
                </label>
                {storeInVault && (
                  <div className="form-field">
                    <label htmlFor="user-vault-password">Repository vault password</label>
                    <input
                      id="user-vault-password"
                      type="password"
                      autoComplete="off"
                      value={vaultPassword}
                      onChange={(event) => setVaultPassword(event.target.value)}
                    />
                    <p className="muted">
                      Enter a new user password. Its hash is saved automatically for this user. Set up the repository
                      vault in the header first.
                    </p>
                  </div>
                )}
                {saveError && <span className="field-hint field-hint-error">{saveError}</span>}
              </div>
              <div className="form-field">
                <label htmlFor="user-description">Description</label>
                <input
                  id="user-description"
                  value={draft.description ?? ''}
                  onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                  placeholder="Deployment user"
                />
              </div>
              <div className="form-field">
                <label htmlFor="user-type">Account type</label>
                <select
                  id="user-type"
                  value={draft.isSystemUser ? 'system' : draft.isNormalUser ? 'normal' : 'default'}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      isNormalUser: event.target.value === 'normal',
                      isSystemUser: event.target.value === 'system',
                    })
                  }
                >
                  <option value="default">NixOS default</option>
                  <option value="normal">Normal user</option>
                  <option value="system">System user</option>
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="user-group">Primary group</label>
                <input
                  id="user-group"
                  value={draft.group ?? ''}
                  onChange={(event) => setOptionalField('group', event.target.value)}
                  placeholder="cert-sync"
                />
                <label className="user-checkbox">
                  <input
                    type="checkbox"
                    checked={draft.createGroup ?? false}
                    onChange={(event) => setDraft({ ...draft, createGroup: event.target.checked })}
                  />
                  Create primary group
                </label>
                <span className="field-hint">
                  Declare the named primary group if it is not supplied by another module.
                </span>
              </div>
              <div className="form-field">
                <label htmlFor="user-home">Home directory</label>
                <input
                  id="user-home"
                  value={draft.home ?? ''}
                  onChange={(event) => setOptionalField('home', event.target.value)}
                  placeholder="/var/lib/cert-sync"
                />
              </div>
              <div className="form-field">
                <label htmlFor="user-shell">Shell</label>
                <input
                  id="user-shell"
                  value={draft.shell ?? ''}
                  onChange={(event) => setOptionalField('shell', event.target.value)}
                  placeholder="bashInteractive"
                />
                <span className="field-hint">
                  Nixpkgs package attribute (for example, bashInteractive or zsh) or an absolute executable path. Leave
                  blank for the NixOS default.
                </span>
              </div>
              <div className="form-field">
                <label htmlFor="user-groups">Extra groups</label>
                <input
                  id="user-groups"
                  value={(draft.extraGroups ?? []).join(', ')}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      extraGroups: event.target.value
                        .split(',')
                        .map((group) => group.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder="wheel, docker"
                />
              </div>
              <fieldset className="user-key-list">
                <legend>Authorized keys</legend>
                {Object.keys(pubkeys).length ? (
                  Object.keys(pubkeys).map((key) => (
                    <label key={key} className="user-checkbox">
                      <input
                        type="checkbox"
                        checked={selectedKeys.includes(key)}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            authorizedKeys: event.target.checked
                              ? [...selectedKeys, key]
                              : selectedKeys.filter((selected) => selected !== key),
                          })
                        }
                      />
                      {key}
                    </label>
                  ))
                ) : (
                  <span className="field-hint">No public keys available.</span>
                )}
              </fieldset>
              <div className="user-dialog-checkboxes">
                <label className="user-checkbox">
                  <input
                    type="checkbox"
                    checked={draft.linger ?? false}
                    onChange={(event) => setDraft({ ...draft, linger: event.target.checked })}
                  />
                  Enable linger
                </label>
              </div>
              <span className="field-hint">{saving ? 'Saving…' : 'Changes are saved automatically.'}</span>
            </fieldset>
          </>
        ) : (
          <div className="module-config-empty">
            <MaterialIcon name="person" />
            <strong>User settings</strong>
            <p>Select a user to edit their account, or add a new user.</p>
          </div>
        )}
      </div>
    </SplitView>
  );
}
