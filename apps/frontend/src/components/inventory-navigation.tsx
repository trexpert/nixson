import { useState } from 'react';
import type { MachineSummary } from './machines-view';
import { MaterialIcon } from './material-icon';
import type { TemplateSummary } from './templates-view';

type Props = {
  machines: MachineSummary[];
  templates: TemplateSummary[];
  selected: string;
  section: 'machines' | 'templates' | 'pubkeys' | 'deployment';
  disabled?: boolean;
  onSectionChange: (section: 'machines' | 'templates') => void;
  onAdd: (section: 'machines' | 'templates') => void;
  onSelectMachine: (name: string) => void;
  onSelectTemplate: (name: string) => void;
};

export function InventoryNavigation({
  machines,
  templates,
  selected,
  section,
  disabled = false,
  onSectionChange,
  onAdd,
  onSelectMachine,
  onSelectTemplate,
}: Props) {
  const [expanded, setExpanded] = useState({ machines: true, templates: true });
  const groups = [
    { id: 'machines' as const, label: 'Machines', items: machines, onSelect: onSelectMachine },
    { id: 'templates' as const, label: 'Templates', items: templates, onSelect: onSelectTemplate },
  ];

  return (
    <div className="inventory-tree" aria-label="Inventory navigation">
      <div className="nav-label">Inventory</div>
      {groups.map((group) => (
        <div className="tree-group" key={group.id}>
          <div className="tree-group-heading">
            <button
              className="tree-disclosure"
              onClick={() => setExpanded((current) => ({ ...current, [group.id]: !current[group.id] }))}
              aria-expanded={expanded[group.id]}
              aria-label={`${expanded[group.id] ? 'Collapse' : 'Expand'} ${group.label}`}
            >
              <span className={expanded[group.id] ? 'disclosure-icon expanded' : 'disclosure-icon'}>
                <MaterialIcon name="chevron_right" />
              </span>
            </button>
            <button className="tree-group-link" onClick={() => onSectionChange(group.id)}>
              <span>{group.label}</span>
              <small>{group.items.length}</small>
            </button>
            <button
              className="tree-add"
              onClick={() => onAdd(group.id)}
              disabled={disabled}
              aria-label={`Add ${group.id === 'machines' ? 'machine' : 'template'}`}
              title={disabled ? 'Deployment in progress' : `Add ${group.id === 'machines' ? 'machine' : 'template'}`}
            >
              <MaterialIcon name="add" />
            </button>
          </div>
          {expanded[group.id] && (
            <div className="tree-items">
              {group.items.map((item) => (
                <button
                  key={item.name}
                  className={section === group.id && selected === item.name ? 'selected' : ''}
                  onClick={() => group.onSelect(item.name)}
                  title={item.name}
                >
                  <span className="tree-branch" aria-hidden="true" />
                  <span>{item.name}</span>
                </button>
              ))}
              {!group.items.length && <span className="tree-empty">None yet</span>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
