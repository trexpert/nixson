import type { ModuleInfo, ModuleOption } from '../api';
import { api } from '../api';
import { IconButton } from './icon-button';
import { MaterialIcon } from './material-icon';
import { RandomizeIcon } from './randomize-icon';
import { StringListField } from './string-list-field';

type Json = Record<string, any>;

function optionValue(value: Json | undefined, name: string) {
  return name.split('.').reduce<unknown>((current, part) => {
    if (typeof current !== 'object' || current === null || !Object.hasOwn(current, part)) {
      return undefined;
    }
    return (current as Json)[part];
  }, value);
}

function setOptionValue(value: Json, name: string, next: unknown): Json {
  const [part, ...rest] = name.split('.');
  if (rest.length === 0) return { ...value, [part]: next };

  const child = typeof value[part] === 'object' && value[part] !== null ? value[part] : {};
  return { ...value, [part]: setOptionValue(child, rest.join('.'), next) };
}

type Props = {
  moduleId: string;
  options: ModuleInfo['options'];
  value: Json;
  inheritedValue?: Json;
  users: string[];
  disabled?: boolean;
  onChange: (value: Json) => void;
};

function defaultValue(option: ModuleOption) {
  if (option.default !== undefined) return option.default;
  if (option.type === 'list') return [];
  if (option.type === 'bool') return false;
  if (option.type === 'enum') return option.values?.[0] ?? '';
  return '';
}

export function ModuleConfigFields({
  moduleId,
  options,
  value,
  inheritedValue,
  users,
  disabled = false,
  onChange,
}: Props) {
  function configuredValue(name: string) {
    const stored = optionValue(value, name);
    return stored === undefined ? optionValue(inheritedValue, name) : stored;
  }

  function effectiveValue(name: string, option: ModuleOption) {
    const stored = configuredValue(name);
    if (stored !== undefined) return stored;

    const from = option.defaultFrom;
    if (!from || !options[from]) return defaultValue(option);

    const source = configuredValue(from);
    return source === undefined ? defaultValue(options[from]) : source;
  }

  function update(name: string, next: unknown) {
    onChange(setOptionValue(value, name, next));
  }

  async function randomize(name: string) {
    const { port } = await api<{ port: number }>('/random-port', {
      method: 'POST',
      body: '{}',
    });
    update(name, port);
  }

  function copy(name: string, option: ModuleOption) {
    const isDefault = configuredValue(name) === undefined;
    return (
      <span className="option-copy">
        <span className="option-label">{option.label ?? name}</span>
        <code className="option-path">
          mod-{moduleId}.{name}
        </code>
        {isDefault && <span className="option-default">Default</span>}
      </span>
    );
  }

  function field(name: string, option: ModuleOption) {
    const current = effectiveValue(name, option);

    if (option.widget === 'checkbox') {
      return (
        <label className="option-row option-row-boolean" key={name}>
          <span className="switch">
            <input
              type="checkbox"
              checked={Boolean(current)}
              onChange={(event) => update(name, event.target.checked)}
              disabled={disabled}
            />
            <span className="switch-track">
              <span className="switch-thumb" />
            </span>
          </span>
          {copy(name, option)}
        </label>
      );
    }

    if (option.widget === 'user-list') {
      const selected: string[] = Array.isArray(current) ? current : [];
      return (
        <div className="option-row" key={name}>
          {copy(name, option)}
          {users.length === 0 ? (
            <p className="option-empty">This template has no users yet.</p>
          ) : (
            <div className="chip-list" role="group" aria-label={option.label ?? name}>
              {users.map((user) => {
                const isSelected = selected.includes(user);
                return (
                  <button
                    type="button"
                    key={user}
                    className={`chip${isSelected ? ' selected' : ''}`}
                    aria-pressed={isSelected}
                    disabled={disabled}
                    onClick={() =>
                      update(name, isSelected ? selected.filter((entry) => entry !== user) : [...selected, user])
                    }
                  >
                    {user}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (option.widget === 'string-list') {
      return (
        <div className="option-row" key={name}>
          {copy(name, option)}
          <StringListField
            value={Array.isArray(current) ? current : []}
            onChange={(next) => update(name, next)}
            disabled={disabled}
          />
        </div>
      );
    }

    if (option.widget === 'firewall-ports' && typeof option.itemType === 'object') {
      const rows: Json[] = Array.isArray(current) ? current : [];
      const fields = option.itemType.fields;
      const columns = `repeat(${Object.keys(fields).length}, minmax(0, 1fr)) 32px`;
      return (
        <div className="option-row" key={name}>
          {copy(name, option)}
          <div className="rule-table">
            {rows.length > 0 && (
              <div className="rule-table-head" style={{ gridTemplateColumns: columns }}>
                {Object.entries(fields).map(([fieldName, definition]) => (
                  <span key={fieldName}>{definition.label ?? fieldName}</span>
                ))}
                <span className="visually-hidden">Remove</span>
              </div>
            )}
            {rows.map((row, index) => (
              <div className="rule-row" key={index} style={{ gridTemplateColumns: columns }}>
                {Object.entries(fields).map(([fieldName, definition]) =>
                  definition.widget === 'select' ? (
                    <select
                      key={fieldName}
                      aria-label={definition.label ?? fieldName}
                      value={row[fieldName] ?? ''}
                      onChange={(event) => {
                        const next = [...rows];
                        next[index] = { ...row, [fieldName]: event.target.value };
                        update(name, next);
                      }}
                      disabled={disabled}
                    >
                      <option value="">{definition.label ?? fieldName}</option>
                      {definition.values?.map((choice) => (
                        <option value={choice} key={choice}>
                          {choice}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      key={fieldName}
                      type="number"
                      aria-label={definition.label ?? fieldName}
                      placeholder={definition.label ?? fieldName}
                      min={definition.min}
                      max={definition.max}
                      value={row[fieldName] ?? ''}
                      onChange={(event) => {
                        const next = [...rows];
                        next[index] = {
                          ...row,
                          [fieldName]: event.target.value ? event.target.valueAsNumber : null,
                        };
                        update(name, next);
                      }}
                      disabled={disabled}
                    />
                  )
                )}
                <IconButton
                  danger
                  className="rule-remove"
                  onClick={() =>
                    update(
                      name,
                      rows.filter((_, rowIndex) => rowIndex !== index)
                    )
                  }
                  disabled={disabled}
                  aria-label="Remove rule"
                  title="Remove rule"
                >
                  <MaterialIcon name="delete" />
                </IconButton>
              </div>
            ))}
            <button
              type="button"
              className="rule-add"
              onClick={() =>
                update(name, [
                  ...rows,
                  Object.fromEntries(
                    Object.entries(fields).map(([fieldName, definition]) => [fieldName, defaultValue(definition)])
                  ),
                ])
              }
              disabled={disabled}
            >
              <MaterialIcon name="add" /> Add port
            </button>
          </div>
        </div>
      );
    }

    const input =
      option.widget === 'select' ? (
        <select
          value={typeof current === 'string' || typeof current === 'number' ? current : ''}
          onChange={(event) => update(name, event.target.value)}
          disabled={disabled}
        >
          {option.values?.map((choice) => (
            <option value={choice} key={choice}>
              {choice}
            </option>
          ))}
        </select>
      ) : (
        <input
          type={option.widget === 'number' || option.widget === 'number-random' ? 'number' : 'text'}
          min={option.min}
          max={option.max}
          value={typeof current === 'string' || typeof current === 'number' ? current : ''}
          onChange={(event) =>
            update(
              name,
              option.widget === 'number' || option.widget === 'number-random'
                ? event.target.valueAsNumber
                : event.target.value
            )
          }
          disabled={disabled}
        />
      );

    return (
      <div className="option-row" key={name}>
        {copy(name, option)}
        {option.widget === 'number-random' ? (
          <div className="inline">
            {input}
            <button type="button" className="randomize-button" onClick={() => randomize(name)} disabled={disabled}>
              <RandomizeIcon />
              Randomize
            </button>
          </div>
        ) : (
          input
        )}
      </div>
    );
  }

  return <div className="option-list">{Object.entries(options).map(([name, option]) => field(name, option))}</div>;
}
