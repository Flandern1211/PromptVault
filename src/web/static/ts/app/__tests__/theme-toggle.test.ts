/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/i18n', () => ({
  tUnsafe: (key: string) =>
    ({ 'nav.theme.dark': 'Dark theme', 'nav.theme.light': 'Light theme' })[key] ?? key,
}));

import { initThemeToggle, syncThemeToggle } from '../theme-toggle';

function mount(): HTMLButtonElement {
  document.body.innerHTML = `
    <button id="theme-toggle" type="button" aria-pressed="false">
      <span data-theme-icon="light" class="contents">moon</span>
      <span data-theme-icon="dark" class="hidden contents">sun</span>
    </button>`;
  return document.getElementById('theme-toggle') as HTMLButtonElement;
}

function setDark(dark: boolean): void {
  document.documentElement.classList.toggle('dark', dark);
}

describe('theme toggle', () => {
  let change: ((event: MediaQueryListEvent) => void) | undefined;

  beforeEach(() => {
    document.body.innerHTML = '';
    setDark(false);
    change = undefined;
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: false,
        addEventListener: (_name: string, listener: (event: MediaQueryListEvent) => void) => {
          change = listener;
        },
      }))
    );
    window.setPromptVaultTheme = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.setPromptVaultTheme;
  });

  it('shows the moon and offers the dark theme while light', () => {
    const button = mount();
    syncThemeToggle();
    expect(button.dataset.theme).toBe('light');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.title).toBe('Dark theme');
    expect(button.querySelector('[data-theme-icon="light"]')?.classList.contains('hidden')).toBe(
      false
    );
    expect(button.querySelector('[data-theme-icon="dark"]')?.classList.contains('hidden')).toBe(
      true
    );
  });

  it('shows the sun and offers the light theme while dark', () => {
    setDark(true);
    const button = mount();
    syncThemeToggle();
    expect(button.dataset.theme).toBe('dark');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.title).toBe('Light theme');
    expect(button.querySelector('[data-theme-icon="light"]')?.classList.contains('hidden')).toBe(
      true
    );
    expect(button.querySelector('[data-theme-icon="dark"]')?.classList.contains('hidden')).toBe(
      false
    );
  });

  it('flips the theme through the shared bootstrap and reflects it immediately', () => {
    const button = mount();
    window.setPromptVaultTheme = vi.fn((value: string) => setDark(value === 'dark'));
    initThemeToggle();
    button.click();
    expect(window.setPromptVaultTheme).toHaveBeenCalledWith('dark');
    expect(button.dataset.theme).toBe('dark');
    button.click();
    expect(window.setPromptVaultTheme).toHaveBeenLastCalledWith('light');
    expect(button.dataset.theme).toBe('light');
  });

  it('follows a system theme change', () => {
    const button = mount();
    initThemeToggle();
    setDark(true);
    change?.({ matches: true } as MediaQueryListEvent);
    expect(button.dataset.theme).toBe('dark');
  });

  it('follows the shared bootstrap when authentication applies the account theme', () => {
    const button = mount();
    initThemeToggle();
    setDark(true);
    window.dispatchEvent(new CustomEvent('promptvault:theme-changed'));
    expect(button.dataset.theme).toBe('dark');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.querySelector('[data-theme-icon="dark"]')?.classList.contains('hidden')).toBe(
      false
    );
  });

  it('refreshes the tooltip after a language change', () => {
    const button = mount();
    initThemeToggle();
    button.title = 'stale';
    document.dispatchEvent(new Event('translations-updated'));
    expect(button.title).toBe('Dark theme');
  });
});
