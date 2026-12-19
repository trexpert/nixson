import { useMemo, useState } from 'react';
import { IconButton } from './icon-button';
import { MaterialIcon } from './material-icon';

export type TemplateSummary = {
  name: string;
  modules?: string[];
  packages?: string[];
  users?: Record<string, unknown>;
  [module: `mod-${string}`]: Record<string, unknown> | undefined;
};

type Props = {
  templates: TemplateSummary[];
  onAdd: () => void;
  onSelect: (name: string) => void;
  onCopy: (template: TemplateSummary) => Promise<void>;
  onDelete: (name: string) => void;
  disabled?: boolean;
};

export function TemplatesView({ templates, onAdd, onSelect, onCopy, onDelete, disabled = false }: Props) {
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState('');
  const copyUnavailable = !window.isSecureContext || !navigator.clipboard;
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? templates.filter((template) =>
          [
            template.name,
            ...(template.modules ?? []),
            ...(template.packages ?? []),
            ...Object.keys(template.users ?? {}),
          ].some((value) => value.toLowerCase().includes(needle))
        )
      : templates;
  }, [query, templates]);

  return (
    <section className="machines-card">
      <div className="section-heading">
        <div>
          <h2>Inventory templates</h2>
          <p>
            {templates.length} {templates.length === 1 ? 'template' : 'templates'} in the inventory
          </p>
        </div>
        <button
          className="primary add-button"
          onClick={onAdd}
          disabled={disabled}
          title={disabled ? 'Deployment in progress' : undefined}
        >
          <MaterialIcon name="add" /> Add template
        </button>
      </div>
      <div className="machine-search">
        <MaterialIcon name="search" />
        <label className="visually-hidden" htmlFor="template-search">
          Search templates
        </label>
        <input
          id="template-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search names, modules, packages or users…"
        />
      </div>
      {filtered.length ? (
        <div className="table-wrap">
          <table className="machines-table">
            <thead>
              <tr>
                <th>Template</th>
                <th>Modules</th>
                <th>Packages</th>
                <th>Users</th>
                <th className="actions-column">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((template) => (
                <tr key={template.name} onClick={() => onSelect(template.name)}>
                  <td data-label="Template">
                    <button
                      className="machine-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(template.name);
                      }}
                    >
                      {template.name}
                    </button>
                  </td>
                  <td data-label="Modules">{template.modules?.length ?? 0}</td>
                  <td data-label="Packages">{template.packages?.length ?? 0}</td>
                  <td data-label="Users">{Object.keys(template.users ?? {}).length}</td>
                  <td data-label="Actions">
                    <div className="row-actions">
                      <IconButton
                        aria-label={`Copy ${template.name} JSON`}
                        title={
                          copied === template.name
                            ? 'Copied'
                            : copyUnavailable
                              ? 'Copying requires a secure context (HTTPS)'
                              : 'Copy JSON'
                        }
                        disabled={copyUnavailable}
                        onClick={(event) => {
                          event.stopPropagation();
                          onCopy(template)
                            .then(() => setCopied(template.name))
                            .catch(() => {});
                        }}
                      >
                        <MaterialIcon name="content_copy" />
                      </IconButton>
                      <IconButton
                        aria-label={`Edit ${template.name}`}
                        title={disabled ? 'Deployment in progress' : 'Edit'}
                        disabled={disabled}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelect(template.name);
                        }}
                      >
                        <MaterialIcon name="edit" />
                      </IconButton>
                      <IconButton
                        danger
                        aria-label={`Delete ${template.name}`}
                        title={disabled ? 'Deployment in progress' : 'Delete'}
                        disabled={disabled}
                        onClick={(event) => {
                          event.stopPropagation();
                          onDelete(template.name);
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
          <strong>{templates.length ? 'No matching templates' : 'No templates yet'}</strong>
          <p>
            {templates.length
              ? 'Try a different search.'
              : 'Add a template to define a reusable configuration profile.'}
          </p>
        </div>
      )}
    </section>
  );
}
