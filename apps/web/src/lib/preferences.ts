import { Store } from './store.ts';

export type Theme = 'system' | 'light' | 'dark';
const KEY = 'syncboard:theme';

function read(): Theme {
  const value = localStorage.getItem(KEY);
  return value === 'light' || value === 'dark' ? value : 'system';
}

export const theme = new Store<Theme>(read());

export function applyTheme(): void {
  document.documentElement.dataset['theme'] = theme.get();
}

export function setTheme(value: Theme): void {
  localStorage.setItem(KEY, value);
  theme.set(value);
  applyTheme();
}
