import { useEffect, useRef, useState } from 'react';

type Props = {
  value: string[];
  disabled?: boolean;
  onChange: (value: string[]) => void;
};

function parse(value: string) {
  return value
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function StringListField({ value, disabled = false, onChange }: Props) {
  const normalizedValue = value.join('\n');
  const [draft, setDraft] = useState(normalizedValue);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(normalizedValue);
  }, [normalizedValue]);

  return (
    <textarea
      className="option-textarea"
      value={draft}
      onFocus={() => {
        focused.current = true;
      }}
      onChange={(event) => {
        setDraft(event.target.value);
        onChange(parse(event.target.value));
      }}
      onBlur={(event) => {
        focused.current = false;
        setDraft(parse(event.target.value).join('\n'));
      }}
      placeholder="One value per line"
      disabled={disabled}
    />
  );
}
