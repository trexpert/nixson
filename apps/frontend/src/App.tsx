import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, type HostKeyRequest, type ModuleInfo, type RepositoryStatus } from './api';
import { DeploymentView, type Deployment } from './components/deployment-view';
import { Footer } from './components/footer';
import { InstallerHeader } from './components/installer-header';
import { InventorySidebar } from './components/inventory-sidebar';
import { IconButton } from './components/icon-button';
import { HostKeyDialog } from './components/host-key-dialog';
import { MaterialIcon } from './components/material-icon';
import { WireGuardPeers } from './components/wireguard-peers';
import { ModuleTiles } from './components/module-tiles';
import { Notifications } from './components/notifications';
import type { DeploymentOperation } from './components/deployment-console';
import { MachinesView, type MachineSummary } from './components/machines-view';
import { PubkeysView } from './components/pubkeys-view';
import { RepositoryControls } from './components/repository-controls';
import { StandaloneBanner } from './components/standalone-banner';
import { TemplatesView, type TemplateSummary } from './components/templates-view';
import { UserManagement, type RememberedPasswords } from './components/user-management';

type Json = Record<string, any>;
type Section = 'machines' | 'templates' | 'pubkeys' | 'deployment';
type SectionValues = Record<Section, any>;
type ConfigurationTab = 'users' | 'hypervisor' | 'disk-setup' | 'net' | 'features';
const sections: Section[] = ['machines', 'templates', 'pubkeys', 'deployment'];
const moduleTabs: { id: Exclude<ConfigurationTab, 'users'>; label: string; path: string }[] = [
  { id: 'hypervisor', label: 'Hypervisor', path: '/modules/hypervisor' },
  { id: 'disk-setup', label: 'Disks', path: '/modules/disk-setup' },
  { id: 'net', label: 'Networking', path: '/modules/net' },
  { id: 'features', label: 'Features', path: '/modules' },
];

function route() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts[0] === 'machine')
    return {
      section: 'machines' as Section,
      machine: parts[1] ? decodeURIComponent(parts[1]) : '',
    };
  if (parts[0] === 'template')
    return {
      section: 'templates' as Section,
      machine: parts[1] ? decodeURIComponent(parts[1]) : '',
    };
  return {
    section: sections.includes(parts[0] as Section) ? (parts[0] as Section) : 'machines',
    machine: '',
  };
}

const emptyMachine = (): Json => ({
  hostname: '',
  template: '',
  custom: {},
});
const emptyTemplate = (): Json => ({
  modules: [],
  users: {},
  packages: [],
});

function pretty(value: unknown) {
  return JSON.stringify(value, null, 2);
}

function validFileName(name: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) && !name.endsWith('.json');
}

export default function App() {
  const initial = route();
  const [section, setSection] = useState<Section>(initial.section);
  const [machines, setMachines] = useState<MachineSummary[]>([]);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [modules, setModules] = useState<Record<string, ModuleInfo[]>>({});
  const [detailView, setDetailView] = useState<'ui' | 'json'>('ui');
  const [configurationTab, setConfigurationTab] = useState<ConfigurationTab>('users');
  const [rememberedPasswords, setRememberedPasswords] = useState<RememberedPasswords>({});
  const [selected, setSelected] = useState(initial.machine);
  const [savedMachine, setSavedMachine] = useState('');
  const persistedConfiguration = useRef('');
  // Route names exist before their configuration has finished loading.
  const loadedConfiguration = useRef<{ section: Section; name: string } | null>(null);
  const saveQueue = useRef(Promise.resolve());
  const [nameDraft, setNameDraft] = useState(initial.machine);
  const [values, setValues] = useState<SectionValues>(() => ({
    machines: emptyMachine(),
    templates: emptyTemplate(),
    pubkeys: {},
    deployment: [],
  }));
  const [rawValues, setRawValues] = useState<Record<Section, string>>(() => ({
    machines: pretty(emptyMachine()),
    templates: pretty(emptyTemplate()),
    pubkeys: pretty({}),
    deployment: pretty([]),
  }));
  const [hostnameManual, setHostnameManual] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [repository, setRepository] = useState<RepositoryStatus | null>(null);
  const [hostKey, setHostKey] = useState<HostKeyRequest | null>(null);
  const [hostKeyBusy, setHostKeyBusy] = useState(false);
  const [hostKeyError, setHostKeyError] = useState('');
  const currentHostKey = useRef<HostKeyRequest | null>(null);
  const pendingHostKeyDecision = useRef<string | null>(null);
  const hostKeyRefreshGeneration = useRef(0);
  const previousRepositoryState = useRef<string | null>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const deploymentInProgress = repository?.operation === 'deploying';
  const pathname = window.location.pathname;
  const machineDetail = section === 'machines' && pathname.startsWith('/machine/');
  const templateDetail = section === 'templates' && pathname.startsWith('/template/');
  const title = useMemo(
    () =>
      section === 'machines'
        ? 'Machines'
        : section === 'templates'
          ? 'Templates'
          : section === 'pubkeys'
            ? 'Public Keys'
            : 'Deployment',
    [section]
  );
  const value = values[section];
  const raw = rawValues[section];

  useLayoutEffect(() => {
    if (workspaceRef.current) workspaceRef.current.scrollTop = 0;
  }, [pathname]);

  useEffect(() => {
    if (
      !(machineDetail || templateDetail) ||
      deploymentInProgress ||
      !selected ||
      loadedConfiguration.current?.section !== section ||
      loadedConfiguration.current?.name !== selected ||
      nameDraft !== selected ||
      raw === persistedConfiguration.current
    )
      return;
    try {
      JSON.parse(raw);
    } catch {
      return;
    }
    const target = section;
    const entry = selected;
    let pending = true;
    const persist = () => {
      if (!pending) return;
      pending = false;
      saveQueue.current = saveQueue.current.then(async () => {
        try {
          await api(`/${target}/${encodeURIComponent(entry)}`, { method: 'PUT', body: raw });
          if (
            window.location.pathname ===
            `/${target === 'machines' ? 'machine' : 'template'}/${encodeURIComponent(entry)}`
          ) {
            persistedConfiguration.current = raw;
            if (target === 'machines') setSavedMachine(raw);
            setStatus('Saved');
          }
          await Promise.all([refresh(target), refreshRepositoryStatus()]);
        } catch (e: any) {
          setError(e.message);
        }
      });
    };
    const timer = window.setTimeout(persist, 400);
    return () => {
      window.clearTimeout(timer);
      persist();
    };
  }, [raw, selected, nameDraft, section, machineDetail, templateDetail, deploymentInProgress]);

  function setSectionValue(target: Section, next: any) {
    setValues((current) => ({ ...current, [target]: next }));
    setRawValues((current) => ({ ...current, [target]: pretty(next) }));
  }

  async function refresh(target = section) {
    setError('');
    if (target === 'deployment') {
      const [deployment, machineList] = await Promise.all([
        api<Deployment[]>('/deployment'),
        api<MachineSummary[]>('/machines'),
      ]);
      setSectionValue(target, deployment);
      setMachines(machineList);
      return;
    }
    if (target === 'pubkeys') {
      const data = await api<Json>('/pubkeys');
      setSectionValue(target, data);
      setSelected('pubkeys');
      return;
    }
    if (target === 'machines') {
      const list = await api<MachineSummary[]>('/machines');
      setMachines(list);
      const [templateList, deployments] = await Promise.all([
        api<TemplateSummary[]>('/templates'),
        api<Deployment[]>('/deployment'),
      ]);
      setTemplates(templateList);
      setSectionValue('deployment', deployments);
      return;
    }
    setTemplates(await api<TemplateSummary[]>('/templates'));
  }

  async function refreshModules() {
    const entries = await Promise.all(
      moduleTabs.map(async ({ id, path }) => [id, await api<ModuleInfo[]>(path)] as const)
    );
    setModules(Object.fromEntries(entries));
  }

  async function refreshInventory() {
    await Promise.all([refresh(section), refreshModules()]);
    if (!selected || section === 'pubkeys') return;
    try {
      if (section === 'machines') await openMachine(selected, true);
      if (section === 'templates') await openTemplate(selected, true);
    } catch {
      navigate(section);
    }
  }

  async function refreshRepositoryStatus() {
    const next = await api<RepositoryStatus>('/repository/status');
    const previous = previousRepositoryState.current;
    previousRepositoryState.current = next.state;
    setRepository(next);
    if (
      ['initializing', 'waiting-for-host-key'].includes(previous || '') &&
      !['initializing', 'waiting-for-host-key', 'failed'].includes(next.state)
    )
      refreshInventory().catch((e) => setError(e.message));
    return next;
  }

  async function refreshHostKey() {
    const generation = ++hostKeyRefreshGeneration.current;
    const next = await api<HostKeyRequest | null>('/ssh/host-key');
    if (generation !== hostKeyRefreshGeneration.current) return;
    if (currentHostKey.current && !next && pendingHostKeyDecision.current === currentHostKey.current.id) return;
    if (currentHostKey.current && !next) setStatus('The host-key request ended; the operation was not resumed.');
    currentHostKey.current = next;
    setHostKey(next);
  }

  function showHostKeyRequest(request: HostKeyRequest) {
    hostKeyRefreshGeneration.current += 1;
    currentHostKey.current = request;
    setHostKey(request);
  }

  async function decideHostKey(decision: 'approve' | 'decline') {
    if (!hostKey || hostKeyBusy) return;
    hostKeyRefreshGeneration.current += 1;
    setHostKeyBusy(true);
    setHostKeyError('');
    pendingHostKeyDecision.current = hostKey.id;
    try {
      await api(`/ssh/host-key/${encodeURIComponent(hostKey.id)}/${decision}`, {
        method: 'POST',
        body: '{}',
      });
      hostKeyRefreshGeneration.current += 1;
      currentHostKey.current = null;
      setHostKey(null);
      await refreshRepositoryStatus();
    } catch (e: any) {
      setHostKeyError(e.message);
      pendingHostKeyDecision.current = null;
      await refreshHostKey().catch(() => {});
    } finally {
      pendingHostKeyDecision.current = null;
      setHostKeyBusy(false);
    }
  }

  async function openMachine(name: string, replace = false) {
    const [data, deployments] = await Promise.all([
      api<Json>(`/machines/${encodeURIComponent(name)}`),
      api<Deployment[]>('/deployment'),
    ]);
    setSectionValue('deployment', deployments);
    window.history[replace ? 'replaceState' : 'pushState']({}, '', `/machine/${encodeURIComponent(name)}`);
    setSection('machines');
    setSelected(name);
    setNameDraft(name);
    setHostnameManual(true);
    loadedConfiguration.current = { section: 'machines', name };
    persistedConfiguration.current = pretty(data);
    setSectionValue('machines', data);
    setSavedMachine(pretty(data));
    setStatus('');
    setError('');
  }

  async function openTemplate(name: string, replace = false) {
    const [data, machineList, deployments] = await Promise.all([
      api<Json>(`/templates/${encodeURIComponent(name)}`),
      api<MachineSummary[]>('/machines'),
      api<Deployment[]>('/deployment'),
    ]);
    setMachines(machineList);
    setSectionValue('deployment', deployments);
    window.history[replace ? 'replaceState' : 'pushState']({}, '', `/template/${encodeURIComponent(name)}`);
    setSection('templates');
    setSelected(name);
    setNameDraft(name);
    loadedConfiguration.current = { section: 'templates', name };
    persistedConfiguration.current = pretty(data);
    setSectionValue('templates', data);
    setStatus('');
    setError('');
  }

  async function initializeNewEntry(target: Section, replace = false) {
    const data = target === 'machines' ? emptyMachine() : emptyTemplate();
    window.history[replace ? 'replaceState' : 'pushState'](
      {},
      '',
      target === 'machines' ? '/machine/new' : '/template/new'
    );
    setSection(target);
    loadedConfiguration.current = null;
    setSelected('');
    setNameDraft('');
    setHostnameManual(false);
    setSectionValue(target, data);
    setStatus('');
    setError('');
  }

  useEffect(() => {
    currentHostKey.current = hostKey;
  }, [hostKey]);

  useEffect(() => {
    refresh()
      .then(() => {
        if (initial.machine)
          return initial.machine === 'new'
            ? initializeNewEntry(initial.section, true)
            : initial.section === 'machines'
              ? openMachine(initial.machine, true)
              : openTemplate(initial.machine, true);
      })
      .catch((e) => setError(e.message));
    refreshRepositoryStatus()
      .then((next) => {
        if (next.enabled) refreshHostKey().catch(() => {});
      })
      .catch((e) => setError(e.message));
    refreshModules().catch(() => {});
    Promise.all([api<MachineSummary[]>('/machines'), api<TemplateSummary[]>('/templates')])
      .then(([machineList, templateList]) => {
        setMachines(machineList);
        setTemplates(templateList);
      })
      .catch(() => {});
    api<Record<string, string>>('/pubkeys')
      .then((pubkeys) => setSectionValue('pubkeys', pubkeys))
      .catch(() => {});
    const repositoryPoll = window.setInterval(() => {
      api<RepositoryStatus>('/repository/status')
        .then((next) => {
          const previous = previousRepositoryState.current;
          previousRepositoryState.current = next.state;
          setRepository(next);
          if (
            ['initializing', 'waiting-for-host-key'].includes(previous || '') &&
            !['initializing', 'waiting-for-host-key', 'failed'].includes(next.state)
          )
            refreshInventory().catch(() => {});
          if (next.enabled) refreshHostKey().catch(() => {});
        })
        .catch(() => {});
    }, 3000);
    const pop = () => {
      const next = route();
      setSection(next.section);
      setSelected('');
      if (next.machine)
        (next.machine === 'new'
          ? initializeNewEntry(next.section, true)
          : next.section === 'machines'
            ? openMachine(next.machine, true)
            : openTemplate(next.machine, true)
        ).catch((e) => setError(e.message));
    };
    window.addEventListener('popstate', pop);
    return () => {
      window.clearInterval(repositoryPoll);
      window.removeEventListener('popstate', pop);
    };
  }, []);

  function navigate(next: Section) {
    window.history.pushState({}, '', `/${next}`);
    setSection(next);
    setSelected('');
    setStatus('');
    refresh(next).catch((e) => setError(e.message));
  }

  async function newEntry() {
    try {
      await initializeNewEntry(section);
    } catch (e: any) {
      setError(e.message);
    }
  }

  function cloneEntry() {
    window.history.pushState({}, '', section === 'machines' ? '/machine/new' : '/template/new');
    loadedConfiguration.current = null;
    setSelected('');
    setNameDraft('');
    setHostnameManual(true);
    setSectionValue(section, value);
    setStatus('');
    setError('');
  }

  function update(next: Json) {
    // Password hashing can finish after the user has left this entry.
    const path = `/${section === 'machines' ? 'machine' : 'template'}/${encodeURIComponent(selected)}`;
    if (selected && window.location.pathname !== path) {
      saveQueue.current = saveQueue.current.then(async () => {
        try {
          await api(`/${section}/${encodeURIComponent(selected)}`, { method: 'PUT', body: JSON.stringify(next) });
          await refreshRepositoryStatus();
        } catch (e: any) {
          setError(e.message);
        }
      });
      return;
    }
    setSectionValue(section, next);
  }

  function setEntryName(name: string) {
    setNameDraft(name);
    if (section === 'machines' && !hostnameManual) setMachineField('hostname', name);
  }

  async function save() {
    try {
      setError('');
      await saveQueue.current;
      if (!nameDraft) throw new Error('Filename/name is required');
      if (!validFileName(nameDraft)) throw new Error('File name must not contain spaces or special characters');
      const parsed = JSON.parse(raw);
      const renamed = !!selected && selected !== nameDraft;
      await api(
        renamed ? `/${section}/${encodeURIComponent(selected)}/rename` : `/${section}/${encodeURIComponent(nameDraft)}`,
        {
          method: renamed ? 'POST' : 'PUT',
          body: JSON.stringify(renamed ? { name: nameDraft, value: parsed } : parsed),
        }
      );
      loadedConfiguration.current = { section, name: nameDraft };
      persistedConfiguration.current = pretty(parsed);
      setSelected(nameDraft);
      setSectionValue(section, parsed);
      if (section === 'machines') setSavedMachine(pretty(parsed));
      setStatus(renamed ? 'Renamed and saved' : 'Saved');
      await Promise.all([refresh(section), refreshRepositoryStatus()]);
      window.history.replaceState(
        {},
        '',
        `/${section === 'machines' ? 'machine' : 'template'}/${encodeURIComponent(nameDraft)}`
      );
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function savePubkeys(pubkeys: Record<string, string>) {
    try {
      setError('');
      await api('/pubkeys', { method: 'PUT', body: JSON.stringify(pubkeys) });
      setSectionValue('pubkeys', pubkeys);
      setStatus('Public keys saved');
      await refreshRepositoryStatus();
    } catch (e: any) {
      setError(e.message);
      throw e;
    }
  }

  async function saveDeployments(deployments: Deployment[], vaultPassword?: string) {
    try {
      setError('');
      const saved = await api<Deployment[]>('/deployment', {
        method: 'PUT',
        body: JSON.stringify(vaultPassword ? { deployments, vaultPassword } : deployments),
      });
      setSectionValue('deployment', saved);
      setStatus('Deployments saved');
      await refreshRepositoryStatus();
    } catch (e: any) {
      setError(e.message);
      throw e;
    }
  }

  async function remove(name = selected) {
    if (!name || section === 'pubkeys' || !confirm(`Delete ${name}.json?`)) return;
    try {
      await api(`/${section}/${encodeURIComponent(name)}`, {
        method: 'DELETE',
      });
      await Promise.all([refresh(section), refreshRepositoryStatus()]);
      setStatus('Deleted');
      navigate(section);
    } catch (e: any) {
      setError(e.message);
    }
  }

  function setMachineField(key: string, fieldValue: any) {
    update({ ...value, [key]: fieldValue });
  }

  async function copyMachine(machine: MachineSummary) {
    try {
      const { name, ...definition } = machine;
      await navigator.clipboard.writeText(`${pretty(definition)}\n`);
      setStatus(`${name} JSON copied`);
      setError('');
    } catch {
      setError('Could not copy machine JSON');
      throw new Error('Could not copy machine JSON');
    }
  }

  async function copyTemplate(template: TemplateSummary) {
    try {
      const { name, ...definition } = template;
      await navigator.clipboard.writeText(`${pretty(definition)}\n`);
      setStatus(`${name} JSON copied`);
      setError('');
    } catch {
      setError('Could not copy template JSON');
      throw new Error('Could not copy template JSON');
    }
  }

  function renderDeployments(machineFilter?: string, templateFilter?: string) {
    return (
      <DeploymentView
        deployments={values.deployment as Deployment[]}
        machineFilter={machineFilter}
        templateFilter={templateFilter}
        machines={machines}
        onSelectMachine={(name) => openMachine(name).catch((e) => setError(e.message))}
        onSave={saveDeployments}
        onInventoryChanged={async () => {
          await Promise.all([refresh('deployment'), refreshRepositoryStatus()]);
        }}
        onHostKeyRequest={setHostKey}
        disabled={deploymentInProgress}
        repository={repository}
        onOperationChange={(operation: DeploymentOperation | null) => {
          if (operation?.state === 'running') {
            setRepository((current) => (current ? { ...current, operation: 'deploying' } : current));
          } else {
            refreshRepositoryStatus().catch((e) => setError(e.message));
          }
        }}
      />
    );
  }

  return (
    <>
      <HostKeyDialog
        request={hostKey}
        busy={hostKeyBusy}
        error={hostKeyError}
        onApprove={() => decideHostKey('approve')}
        onDecline={() => decideHostKey('decline')}
      />
      {repository?.enabled === false && <StandaloneBanner />}
      <div className={machineDetail || templateDetail ? 'app' : 'app full-width'}>
        <InstallerHeader
          disabled={deploymentInProgress}
          onVaultSaved={async () => {
            await refreshRepositoryStatus();
          }}
          repository={repository}
          onError={setError}
          onMessage={setStatus}
        />
        <div className="content-layout">
          <InventorySidebar
            section={section}
            onSectionChange={navigate}
            machines={machines}
            templates={templates}
            selected={selected}
            disabled={deploymentInProgress}
            onAdd={(target) => {
              if (section !== target) setSection(target);
              initializeNewEntry(target).catch((e) => setError(e.message));
            }}
            onSelectMachine={(name) => openMachine(name).catch((e) => setError(e.message))}
            onSelectTemplate={(name) => openTemplate(name).catch((e) => setError(e.message))}
            repositoryControls={
              repository?.enabled ? (
                <RepositoryControls
                  repository={repository}
                  onRepositoryChange={setRepository}
                  onInventoryRefresh={refreshInventory}
                  onHostKeyRequest={showHostKeyRequest}
                  onError={setError}
                  onMessage={setStatus}
                />
              ) : null
            }
          />
          <main ref={workspaceRef} tabIndex={0} aria-label="Inventory workspace">
            <div className="page-heading">
              <div>
                <div className="eyebrow">
                  {machineDetail || templateDetail ? (
                    <a
                      href={`/${section}`}
                      onClick={(event) => {
                        event.preventDefault();
                        navigate(section);
                      }}
                    >
                      {title}
                    </a>
                  ) : (
                    'Inventory'
                  )}
                </div>
                <h1>
                  {machineDetail ? selected || 'New machine' : templateDetail ? selected || 'New template' : title}
                </h1>
                <p>
                  {machineDetail
                    ? 'Machine configuration and network details.'
                    : templateDetail
                      ? 'Reusable machine configuration details.'
                      : section === 'machines'
                        ? 'Manage hosts and their inventory configuration.'
                        : section === 'templates'
                          ? 'Define reusable configuration profiles for your machines.'
                          : section === 'pubkeys'
                            ? 'Manage the SSH keys authorized across your inventory.'
                            : 'Choose a machine and its remote deployment target.'}
                </p>
              </div>
              {(machineDetail || templateDetail) && selected && (
                <div className="page-heading-actions">
                  <IconButton
                    aria-label={`Clone ${selected}`}
                    onClick={cloneEntry}
                    disabled={deploymentInProgress}
                    title={
                      deploymentInProgress
                        ? 'Deployment in progress'
                        : `Clone ${machineDetail ? 'machine' : 'template'}`
                    }
                  >
                    <MaterialIcon name="content_copy" />
                  </IconButton>
                  <IconButton
                    danger
                    aria-label={`Delete ${selected}`}
                    onClick={() => remove()}
                    disabled={deploymentInProgress}
                    title={
                      deploymentInProgress
                        ? 'Deployment in progress'
                        : `Delete ${machineDetail ? 'machine' : 'template'}`
                    }
                  >
                    <MaterialIcon name="delete" />
                  </IconButton>
                </div>
              )}
            </div>
            <Notifications
              error={error}
              message={status}
              onDismissError={() => setError('')}
              onDismissMessage={() => setStatus('')}
            />
            {section === 'machines' && !machineDetail && (
              <MachinesView
                machines={machines}
                onAdd={newEntry}
                onSelect={(name) => openMachine(name).catch((e) => setError(e.message))}
                onSelectTemplate={(name) => openTemplate(name).catch((e) => setError(e.message))}
                onCopy={copyMachine}
                onDelete={remove}
                disabled={deploymentInProgress}
              />
            )}
            {section === 'templates' && !templateDetail && (
              <TemplatesView
                templates={templates}
                onAdd={newEntry}
                onSelect={(name) => openTemplate(name).catch((e) => setError(e.message))}
                onCopy={copyTemplate}
                onDelete={remove}
                disabled={deploymentInProgress}
              />
            )}
            {section !== 'pubkeys' && (machineDetail || templateDetail) && (
              <section className="card detail-metadata">
                <div className="card-heading">
                  <div>
                    <h2>Essentials</h2>
                    <p>Identity{machineDetail ? ' and connection settings' : ''}.</p>
                  </div>
                </div>
                <div>
                  <label htmlFor="file-name">File name</label>
                  <input
                    id="file-name"
                    value={nameDraft}
                    onChange={(e) => setEntryName(e.target.value)}
                    onBlur={() => {
                      if (nameDraft && nameDraft !== selected) void save();
                    }}
                    placeholder={section === 'machines' ? 'machine01' : 'internal'}
                    pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]*"
                  />
                </div>
                {section === 'machines' && machineDetail && (
                  <>
                    <div>
                      <label htmlFor="machine-template">Template</label>
                      <select
                        id="machine-template"
                        value={value.template || ''}
                        onChange={(e) => setMachineField('template', e.target.value)}
                      >
                        <option value="">Select template</option>
                        {templates.map((t) => (
                          <option key={t.name}>{t.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="hostname">Hostname</label>
                      <input
                        id="hostname"
                        value={value.hostname || ''}
                        onChange={(e) => {
                          setHostnameManual(true);
                          setMachineField('hostname', e.target.value);
                        }}
                      />
                    </div>
                  </>
                )}
              </section>
            )}
            {section === 'pubkeys' && (
              <PubkeysView
                pubkeys={value as Record<string, string>}
                onSave={savePubkeys}
                disabled={deploymentInProgress}
              />
            )}
            {section === 'deployment' && renderDeployments()}
            {section !== 'pubkeys' && (machineDetail || templateDetail) && (
              <section className="card grow">
                <div className="editor-head">
                  <div className="editor-head-title">
                    <strong>{detailView === 'ui' ? 'Configuration' : 'JSON configuration'}</strong>
                    <span>
                      {detailView === 'ui'
                        ? `Manage the users and modules included in this ${machineDetail ? 'machine' : 'template'}`
                        : 'Advanced · changes here update the fields above'}
                    </span>
                  </div>
                  <div className="editor-toolbar">
                    {detailView === 'ui' && (
                      <div className="configuration-tabs" role="tablist" aria-label="Configuration sections">
                        <button
                          role="tab"
                          aria-selected={configurationTab === 'users'}
                          className={configurationTab === 'users' ? 'selected' : ''}
                          onClick={() => setConfigurationTab('users')}
                        >
                          User Management
                        </button>
                        {moduleTabs.map((tab) => (
                          <button
                            key={tab.id}
                            role="tab"
                            aria-selected={configurationTab === tab.id}
                            className={configurationTab === tab.id ? 'selected' : ''}
                            onClick={() => setConfigurationTab(tab.id)}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    )}
                    {detailView === 'json' && (
                      <button
                        onClick={() => {
                          try {
                            const parsed = JSON.parse(raw);
                            setSectionValue(section, parsed);
                            setError('');
                          } catch (e: any) {
                            setError(e.message);
                          }
                        }}
                        disabled={deploymentInProgress}
                        title={deploymentInProgress ? 'Deployment in progress' : undefined}
                      >
                        Format JSON
                      </button>
                    )}
                    <div className="view-toggle" role="group" aria-label="Configuration editor view">
                      <button
                        className={detailView === 'ui' ? 'selected' : ''}
                        onClick={() => setDetailView('ui')}
                        aria-pressed={detailView === 'ui'}
                      >
                        UI
                      </button>
                      <button
                        className={detailView === 'json' ? 'selected' : ''}
                        onClick={() => setDetailView('json')}
                        aria-pressed={detailView === 'json'}
                      >
                        JSON
                      </button>
                    </div>
                  </div>
                </div>
                {detailView === 'ui' ? (
                  configurationTab === 'users' ? (
                    <UserManagement
                      key={JSON.stringify([section, selected])}
                      inventoryName={selected}
                      template={value}
                      pubkeys={values.pubkeys as Record<string, string>}
                      onChange={update}
                      rememberedPasswords={rememberedPasswords}
                      setRememberedPasswords={setRememberedPasswords}
                      subject={machineDetail ? 'machine' : 'template'}
                      disabled={deploymentInProgress}
                    />
                  ) : (
                    <ModuleTiles
                      modules={modules[configurationTab] ?? []}
                      modulePrefix={configurationTab === 'features' ? undefined : configurationTab}
                      template={value}
                      wireguardClients={
                        machineDetail && selected && repository?.enabled ? (
                          <WireGuardPeers
                            key={selected}
                            machine={selected}
                            disabled={deploymentInProgress || raw !== savedMachine || nameDraft !== selected}
                            revision={savedMachine}
                            onChanged={async () => {
                              await openMachine(selected, true);
                              await refreshRepositoryStatus();
                            }}
                          />
                        ) : undefined
                      }
                      inheritedConfig={
                        machineDetail ? templates.find((template) => template.name === value.template) : undefined
                      }
                      inheritedModules={
                        machineDetail
                          ? (templates.find((template) => template.name === value.template)?.modules ?? [])
                          : []
                      }
                      inheritedUsers={
                        machineDetail
                          ? Object.keys(templates.find((template) => template.name === value.template)?.users ?? {})
                          : []
                      }
                      onChange={update}
                      disabled={deploymentInProgress}
                    />
                  )
                ) : (
                  <textarea
                    spellCheck={false}
                    value={raw}
                    onChange={(e) => {
                      const next = e.target.value;
                      setRawValues((current) => ({ ...current, [section]: next }));
                      try {
                        const parsed = JSON.parse(next);
                        setValues((current) => ({
                          ...current,
                          [section]: parsed,
                        }));
                      } catch {}
                    }}
                  />
                )}
              </section>
            )}
            {section !== 'pubkeys' && (machineDetail || templateDetail) && (
              <p className="detail-actions">
                Changes are saved automatically to the inventory file. Enter a file name to create a new entry.
              </p>
            )}
            {machineDetail && selected && renderDeployments(selected)}
            {templateDetail && selected && renderDeployments(undefined, selected)}
          </main>
        </div>
        <Footer />
      </div>
    </>
  );
}
