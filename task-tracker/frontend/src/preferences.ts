export const themes = { light: 'Светлая', dark: 'Тёмная', pro: 'Хвоя', terracotta: 'Терракота' };
export const fonts = { system: 'Системный', serif: 'С засечками', mono: 'Моноширинный' };

export const textSizes = { compact: '90 %', standard: '100 %', large: '120 %' };

export function readPreference(key: string) {
  try { return localStorage.getItem(`task-tracker:${key}`); }
  catch { return null; }
}

export function savePreference(key: string, value: string) {
  try { localStorage.setItem(`task-tracker:${key}`, value); }
  catch { /* Selections still apply for the current session. */ }
}

export function initializeAppearance() {
  const theme = readPreference('appearance');
  const font = readPreference('font');
  const size = readPreference('text-size');
  document.documentElement.dataset.textSize = size && Object.hasOwn(textSizes, size) ? size : 'standard';
  document.documentElement.dataset.theme = theme && Object.hasOwn(themes, theme) ? theme : 'light';
  document.documentElement.dataset.font = font && Object.hasOwn(fonts, font) ? font : 'system';
}
