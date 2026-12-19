import { useEffect, useState } from 'react';

type Theme = 'auto' | 'light' | 'dark';

const themes: { name: Theme; label: string; path: string }[] = [
  {
    name: 'auto',
    label: 'Use system theme',
    path: 'M4 5h16v11H4V5zm0-2a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h6v2H7v2h10v-2h-3v-2h6a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H4z',
  },
  {
    name: 'light',
    label: 'Use light theme',
    path: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0-6h1v4h-2V2h1zm0 16h1v4h-2v-4h1zM4.22 5.64 3.51 4.93l1.42-1.42 2.83 2.83-1.42 1.42-2.12-2.12zm12.02 12.02 1.42-1.42 2.83 2.83-1.42 1.42-2.83-2.83zM2 11h4v2H2v-2zm16 0h4v2h-4v-2zM6.34 16.24l1.42 1.42-2.83 2.83-1.42-1.42 2.83-2.83zM17.66 7.76l-1.42-1.42 2.83-2.83 1.42 1.42-2.83 2.83z',
  },
  {
    name: 'dark',
    label: 'Use dark theme',
    path: 'M9.37 5.51A7 7 0 0 0 18.49 14.63 7 7 0 1 1 9.37 5.51zM12.1 2.08A9 9 0 1 0 21.92 11.9 9 9 0 0 1 12.1 2.08z',
  },
];

function savedTheme(): Theme {
  const saved = localStorage.getItem('theme');
  return saved === 'light' || saved === 'dark' ? saved : 'auto';
}

function applyTheme(theme: Theme) {
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.dataset.theme = theme;
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => {
    const initial = savedTheme();
    applyTheme(initial);
    return initial;
  });

  useEffect(() => {
    applyTheme(theme);
    if (theme === 'auto') localStorage.removeItem('theme');
    else localStorage.setItem('theme', theme);
  }, [theme]);

  return (
    <div className="theme-toggle" role="group" aria-label="Color theme">
      {themes.map((option) => (
        <button
          key={option.name}
          className={theme === option.name ? 'selected' : ''}
          onClick={() => setTheme(option.name)}
          aria-label={option.label}
          aria-pressed={theme === option.name}
          title={option.label}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={option.path} />
          </svg>
        </button>
      ))}
    </div>
  );
}
