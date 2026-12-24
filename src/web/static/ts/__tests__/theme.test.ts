/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import bootstrap from '../../theme.js?raw';

function startTheme(systemDark: boolean): (matches: boolean) => void {
  const scheme = new EventTarget();
  const media = Object.assign(scheme, { matches: systemDark });
  vi.stubGlobal('matchMedia', () => media);
  window.eval(bootstrap);
  return (matches) => {
    media.matches = matches;
    media.dispatchEvent(new Event('change'));
  };
}

function clearThemeCookie(): void {
  document.cookie = 'promptvault_theme=; max-age=0; path=/';
}

beforeEach(() => {
  clearThemeCookie();
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
});

afterEach(() => {
  document.documentElement.classList.remove('dark');
  document.documentElement.style.backgroundColor = '';
  document.documentElement.style.colorScheme = '';
  clearThemeCookie();
  vi.unstubAllGlobals();
});

describe('theme bootstrap', () => {
  it('restores a saved override before paint and ignores OS changes in that mode', () => {
    window.localStorage.setItem('promptvault.theme', 'dark');
    const changeSystem = startTheme(false);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.backgroundColor).toBe('rgb(11, 15, 20)');
    window.setPromptVaultTheme?.('light');
    changeSystem(true);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem('promptvault.theme')).toBe('light');
  });

  it('follows changes to the OS scheme in system mode', () => {
    const changeSystem = startTheme(true);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    changeSystem(false);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    window.setPromptVaultTheme?.('dark');
    window.setPromptVaultTheme?.('system');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem('promptvault.theme')).toBe('system');
  });

  it('falls back to the OS scheme for an unknown stored value', () => {
    window.localStorage.setItem('promptvault.theme', 'unknown');
    startTheme(true);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('prefers the server-readable cookie over stale local storage', () => {
    window.localStorage.setItem('promptvault.theme', 'light');
    document.cookie = 'promptvault_theme=dark; path=/';
    startTheme(false);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('writes both cookie and localStorage when the preference changes', () => {
    startTheme(false);
    window.setPromptVaultTheme?.('dark');
    expect(document.cookie).toContain('promptvault_theme=dark');
    expect(window.localStorage.getItem('promptvault.theme')).toBe('dark');
  });

  it('persists the account preference without repainting the current page', () => {
    window.localStorage.setItem('promptvault.theme', 'light');
    startTheme(false);
    window.storePromptVaultTheme?.('dark');
    expect(window.localStorage.getItem('promptvault.theme')).toBe('dark');
    expect(document.cookie).toContain('promptvault_theme=dark');
    // The login page must not flip to dark before navigating to the library.
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
