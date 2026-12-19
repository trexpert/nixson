import type { ReactNode } from 'react';
import { ThemeToggle } from './theme-toggle';
import { InventoryNavigation } from './inventory-navigation';
import type { MachineSummary } from './machines-view';
import type { TemplateSummary } from './templates-view';

type Section = 'machines' | 'templates' | 'pubkeys' | 'deployment';

type Props = {
  section: Section;
  onSectionChange: (section: Section) => void;
  repositoryControls?: ReactNode;
  machines: MachineSummary[];
  templates: TemplateSummary[];
  selected: string;
  disabled?: boolean;
  onAdd: (section: 'machines' | 'templates') => void;
  onSelectMachine: (name: string) => void;
  onSelectTemplate: (name: string) => void;
};

export function InventorySidebar({
  section,
  onSectionChange,
  repositoryControls,
  machines,
  templates,
  selected,
  disabled,
  onAdd,
  onSelectMachine,
  onSelectTemplate,
}: Props) {
  return (
    <aside className="inventory-sidebar">
      <div className="inventory-sidebar-content">
        <nav className="primary-nav" aria-label="Primary navigation">
          <InventoryNavigation
            machines={machines}
            templates={templates}
            selected={selected}
            section={section}
            disabled={disabled}
            onSectionChange={onSectionChange}
            onAdd={onAdd}
            onSelectMachine={onSelectMachine}
            onSelectTemplate={onSelectTemplate}
          />
          <div className="nav-label">Operations</div>
          {(['pubkeys', 'deployment'] as const).map((item) => (
            <button key={item} className={section === item ? 'active' : ''} onClick={() => onSectionChange(item)}>
              {item === 'pubkeys' ? 'Public keys' : 'Deployment'}
            </button>
          ))}
        </nav>
        <div className="actions">
          {repositoryControls}
          <ThemeToggle />
        </div>
      </div>
    </aside>
  );
}
