import React, { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { parseThemePreference, resolveTheme, type ThemePreference } from './theme';

const STORAGE_KEY = 'talentx-theme';
const MEDIA_QUERY = '(prefers-color-scheme: dark)';

function readPreference(): ThemePreference {
  try {
    return parseThemePreference(localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'system';
  }
}

const ThemeContext = createContext<{
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
} | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [preference, setPreference] = useState<ThemePreference>(readPreference);

  useLayoutEffect(() => {
    const media = window.matchMedia(MEDIA_QUERY);
    const apply = () => { document.documentElement.dataset.theme = resolveTheme(preference, media.matches); };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [preference]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) setPreference(readPreference());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const updatePreference = (value: ThemePreference) => {
    setPreference(value);
    try { localStorage.setItem(STORAGE_KEY, value); } catch { /* storage may be unavailable */ }
  };

  return <ThemeContext.Provider value={{ preference, setPreference: updatePreference }}>{children}</ThemeContext.Provider>;
}

export function ThemeControl() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('ThemeControl requires ThemeProvider');
  const Icon = context.preference === 'dark' ? Moon : context.preference === 'light' ? Sun : Monitor;
  return (
    <label className="tx-theme-control" title="Color theme">
      <Icon size={16} aria-hidden="true" />
      <span className="sr-only">Color theme</span>
      <select value={context.preference} onChange={(event) => context.setPreference(event.target.value as ThemePreference)}>
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}
