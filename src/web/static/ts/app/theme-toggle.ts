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

import { reportError } from '@/telemetry';
import { apiPatch } from '@/utils/api';
import { t, tUnsafe } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';

type ThemeName = 'light' | 'dark';

let queuedTheme: ThemeName | null = null;
let themeSaveActive = false;

async function flushAccountThemeSaves(): Promise<void> {
  themeSaveActive = true;
  try {
    while (queuedTheme !== null) {
      const theme = queuedTheme;
      queuedTheme = null;
      try {
        await apiPatch('/api/auth/me', { theme });
      } catch (error) {
        reportError('theme-toggle', 'saveTheme', error);
        // Only surface the error when no newer toggle is waiting to be saved.
        if (queuedTheme === null) {
          showNotification(t('messages.error') || 'Could not save theme', 'error');
        }
      }
    }
  } finally {
    themeSaveActive = false;
  }
}

function queueAccountThemeSave(theme: ThemeName): void {
  queuedTheme = theme;
  if (!themeSaveActive) {
    void flushAccountThemeSaves();
  }
}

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
  // The icon shows the theme in use; the accessible name states it, the title offers the switch.
  button.setAttribute(
    'aria-label',
    tUnsafe(theme === 'dark' ? 'nav.theme.dark' : 'nav.theme.light')
  );
  button.title = tUnsafe(theme === 'dark' ? 'nav.theme.light' : 'nav.theme.dark');
  button.querySelectorAll<HTMLElement>('[data-theme-icon]').forEach((icon) => {
    icon.classList.toggle('hidden', icon.dataset.themeIcon !== theme);
  });
}

function toggleTheme(): void {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  window.setPromptVaultTheme?.(next);
  syncThemeToggle();
  if (window.__AUTH_ENABLED__ === true) {
    // Keep the saved account preference (and theme cookie) in sync so the
    // next page render and later sign-ins use this choice too.
    queueAccountThemeSave(next);
  }
}

/**
 * Wire the toggle and the paths that change the theme without it: the
 * account's saved preference, another tab, or the OS following `system`.
 */
const wiredButtons = new WeakSet<HTMLButtonElement>();

export function initThemeToggle(): void {
  const button = document.getElementById('theme-toggle') as HTMLButtonElement | null;
  if (!button) return;
  if (!wiredButtons.has(button)) {
    wiredButtons.add(button);
    button.addEventListener('click', toggleTheme);
  }
  window.addEventListener('storage', syncThemeToggle);
  window.addEventListener('promptvault:theme-changed', syncThemeToggle);
  if (typeof window.matchMedia === 'function') {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeToggle);
  }
  document.addEventListener('translations-updated', syncThemeToggle);
  syncThemeToggle();
}
