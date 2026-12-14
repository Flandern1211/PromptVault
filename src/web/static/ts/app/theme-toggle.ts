/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * The top bar theme toggle: flips the light/dark preference through
 * `/static/theme.js` and shows the theme in use (sun while dark, moon while
 * light), including the pressed state and the tooltip.
 */

import { tUnsafe } from '@/utils/i18n';

type ThemeName = 'light' | 'dark';

function currentTheme(): ThemeName {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

/** Reflect the theme rendered right now on the toggle. */
export function syncThemeToggle(): void {
  const button = document.getElementById('theme-toggle');
  if (!button) return;
  const theme = currentTheme();
  button.setAttribute('aria-pressed', String(theme === 'dark'));
  button.dataset.theme = theme;
  button.title = tUnsafe(theme === 'dark' ? 'nav.theme.light' : 'nav.theme.dark');
  button.querySelectorAll<HTMLElement>('[data-theme-icon]').forEach((icon) => {
    icon.classList.toggle('hidden', icon.dataset.themeIcon !== theme);
  });
}

function toggleTheme(): void {
  window.setPromptVaultTheme?.(currentTheme() === 'dark' ? 'light' : 'dark');
  syncThemeToggle();
}

/**
 * Wire the toggle and the paths that change the theme without it: the
 * account's saved preference, another tab, or the OS following `system`.
 */
export function initThemeToggle(): void {
  const button = document.getElementById('theme-toggle');
  if (!button) return;
  button.addEventListener('click', toggleTheme);
  window.addEventListener('storage', syncThemeToggle);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeToggle);
  document.addEventListener('translations-updated', syncThemeToggle);
  syncThemeToggle();
}
