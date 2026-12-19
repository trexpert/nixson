import { type ReactNode, useState } from 'react';
import type { ModuleInfo } from '../api';
import { Dialog } from './dialog';
import { IconButton } from './icon-button';
import { MaterialIcon } from './material-icon';
import { ModuleConfigFields } from './module-config-fields';
import { ModuleIcon } from './module-icon';
import { SplitView } from './split-view';

type Json = Record<string, any>;

type Props = {
  modules: ModuleInfo[];
  wireguardClients?: ReactNode;
  modulePrefix?: string;
  template: Json;
  inheritedConfig?: Record<`mod-${string}`, Record<string, unknown> | undefined>;
  inheritedModules?: string[];
  inheritedUsers?: string[];
  onChange: (next: Json) => void;
  disabled?: boolean;
};

const moduleDescriptions: Record<string, string> = {
  apparmor: 'Application access controls',
  audit: 'System security auditing',
  'auto-upgrade': 'Automatic system upgrades',
  'cpu-isolation': 'Dedicated CPU workloads',
  docker: 'Container runtime',
  firewall: 'Network traffic filtering',
  grub: 'System boot loader',
  harden: 'Security hardening defaults',
  'harden-kernel': 'Kernel security settings',
  journal: 'System log management',
  libvirt: 'Virtual machine management',
  networking: 'Network configuration',
  niri: 'Scrollable Wayland compositor',
  nix: 'Nix package manager settings',
  openssh: 'Secure remote access',
  'qemu-guest': 'QEMU guest integration',
  resolved: 'DNS name resolution',
  swap: 'Swap space configuration',
  tmux: 'Terminal multiplexer',
  wireguard: 'Encrypted VPN networking',
};

export function ModuleTiles({
  modules,
  wireguardClients,
  modulePrefix,
  template,
  inheritedConfig,
  inheritedModules = [],
  inheritedUsers = [],
  onChange,
  disabled = false,
}: Props) {
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);
  const [viewingSource, setViewingSource] = useState<string | null>(null);
  const enabledModules: string[] = template.modules ?? [];
  const users = [...new Set([...inheritedUsers, ...Object.keys(template.users ?? {})])];
  const selectedModule = modules.find((module) => module.id === selectedModuleId);
  const sourceModule = modules.find((module) => module.id === viewingSource);

  function templateModuleId(id: string) {
    return modulePrefix ? `${modulePrefix}/${id}` : id;
  }

  function toggle({ id, options }: ModuleInfo) {
    if (disabled) return;
    const storedId = templateModuleId(id);
    if (enabledModules.includes(storedId)) {
      const { [`mod-${id}`]: _removed, ...rest } = template;
      onChange({
        ...rest,
        modules: enabledModules.filter((moduleId) => moduleId !== storedId),
      });
      if (selectedModuleId === id) setSelectedModuleId(null);
    } else {
      const next: Json = { ...template, modules: [...enabledModules, storedId] };
      if (options.enable?.type === 'bool' && options.enable.default === false) {
        next[`mod-${id}`] = { ...template[`mod-${id}`], enable: true };
      }
      onChange(next);
      setSelectedModuleId(id);
    }
  }

  return (
    <>
      <SplitView className="module-workspace">
        <div className="module-tiles" aria-label="Available modules">
          {modules.map((module) => {
            const storedId = templateModuleId(module.id);
            const inherited = inheritedModules.includes(storedId) && !enabledModules.includes(storedId);
            const enabled = enabledModules.includes(storedId) || inherited;
            const active = selectedModuleId === module.id;
            return (
              <div
                key={module.id}
                className={`module-tile ${enabled ? 'enabled' : 'disabled'}${inherited ? ' inherited' : ''}${active ? ' active' : ''}`}
              >
                <button
                  className="module-tile-toggle"
                  onClick={() => (enabled ? setSelectedModuleId(module.id) : toggle(module))}
                  disabled={disabled}
                  title={disabled ? 'Deployment in progress' : inherited ? 'Inherited from template' : undefined}
                  aria-pressed={enabled}
                >
                  <span className="module-icon-wrap">
                    <ModuleIcon moduleId={module.id} />
                  </span>
                  <span className="module-tile-text">
                    <span className="module-tile-name">{module.id}</span>
                    <span className="module-tile-description">
                      {moduleDescriptions[module.id] ?? 'NixOS system module'}
                    </span>
                  </span>
                </button>
                {enabled && module.configured && (
                  <IconButton
                    className="module-tile-configure"
                    onClick={() => setSelectedModuleId(module.id)}
                    disabled={disabled}
                    title={disabled ? 'Deployment in progress' : 'Configure inline'}
                    aria-label={`Configure ${module.id}`}
                  >
                    <MaterialIcon name="chevron_right" />
                  </IconButton>
                )}
                <IconButton
                  className="module-tile-source"
                  onClick={() => setViewingSource(module.id)}
                  title="View module source"
                  aria-label={`View ${module.id} source`}
                  aria-haspopup="dialog"
                >
                  <MaterialIcon name="visibility" />
                </IconButton>
                <button
                  className="module-state"
                  onClick={() => toggle(module)}
                  disabled={disabled || inherited}
                  aria-label={
                    inherited
                      ? `${module.id} inherited from template`
                      : `${enabled ? 'Disable' : 'Enable'} ${module.id}`
                  }
                  title={inherited ? 'Inherited from template' : undefined}
                >
                  {inherited ? <MaterialIcon name="sync" /> : enabled ? 'On' : 'Off'}
                </button>
              </div>
            );
          })}
        </div>
        <div className="module-config-panel">
          {selectedModule?.configured &&
          (enabledModules.includes(templateModuleId(selectedModule.id)) ||
            inheritedModules.includes(templateModuleId(selectedModule.id))) ? (
            <>
              <div className="module-config-heading">
                <div>
                  <span>Module configuration</span>
                  <h3>{selectedModule.id}</h3>
                </div>
                <button className="subtle" onClick={() => setViewingSource(selectedModule.id)}>
                  View source
                </button>
              </div>
              <ModuleConfigFields
                moduleId={selectedModule.id}
                options={selectedModule.options}
                value={template[`mod-${selectedModule.id}`] ?? {}}
                inheritedValue={inheritedConfig?.[`mod-${selectedModule.id}`]}
                users={users}
                disabled={disabled}
                onChange={(next) => onChange({ ...template, [`mod-${selectedModule.id}`]: next })}
              />
              {selectedModule.id === 'wireguard' && wireguardClients}
            </>
          ) : (
            <div className="module-config-empty">
              <MaterialIcon name="settings" />
              <strong>Module settings</strong>
              <p>Select an enabled configurable module to edit its options here.</p>
            </div>
          )}
        </div>
      </SplitView>
      <Dialog
        open={sourceModule !== undefined}
        title={sourceModule ? `${sourceModule.id}.nix` : 'Module source'}
        className="module-view-dialog"
        submitLabel="Close"
        showCancel={false}
        closeOnBackdropClick
        onClose={() => setViewingSource(null)}
        onSubmit={() => setViewingSource(null)}
      >
        {sourceModule && (
          <pre className="module-source">
            <code>{sourceModule.source}</code>
          </pre>
        )}
      </Dialog>
    </>
  );
}
