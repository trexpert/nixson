import { useState } from 'react';
import { IconButton } from './icon-button';

export function PasswordField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="vault-password-field">
      <input
        id="user-password"
        type={visible ? 'text' : 'password'}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <div className="vault-password-actions">
        <IconButton
          aria-label={visible ? 'Hide password' : 'Show password'}
          title={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          onClick={() => setVisible((visible) => !visible)}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
            <circle cx="12" cy="12" r="3" />
            {visible && <path d="m3 3 18 18" />}
          </svg>
        </IconButton>
        <IconButton
          aria-label="Generate a random password"
          title="Generate a random password"
          onClick={() => {
            const bytes = crypto.getRandomValues(new Uint8Array(24));
            onChange(Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''));
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="M3 6h3c5 0 7 12 12 12h3m-4-4 4 4-4 4M3 18h3c2 0 4-3 6-6s4-6 6-6h3m-4-4 4 4-4 4" />
          </svg>
        </IconButton>
      </div>
    </div>
  );
}
