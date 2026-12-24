/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/i18n', () => ({
  t: (key: string) => ({ 'messages.error': 'Error' })[key] ?? key,
  tUnsafe: (key: string) =>
    ({ 'nav.theme.dark': 'Dark theme', 'nav.theme.light': 'Light theme' })[key] ?? key,
}));

vi.mock('@/utils/api', () => ({
  apiPatch: vi.fn(),
}));

vi.mock('@/utils/notifications', () => ({
  showNotification: vi.fn(),
}));

vi.mock('@/telemetry', () => ({
  reportError: vi.fn(),
}));

import { reportError } from '@/telemetry';
import { apiPatch } from '@/utils/api';
import { showNotification } from '@/utils/notifications';
import { initThemeToggle, syncThemeToggle } from '../theme-toggle';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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
    vi.mocked(apiPatch).mockReset();
    vi.mocked(apiPatch).mockResolvedValue({} as never);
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
    delete (window as unknown as { __AUTH_ENABLED__?: boolean }).__AUTH_ENABLED__;
    vi.clearAllMocks();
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

  it('saves the toggled preference to the account when auth is enabled', () => {
    (window as unknown as { __AUTH_ENABLED__?: boolean }).__AUTH_ENABLED__ = true;
    const button = mount();
    window.setPromptVaultTheme = vi.fn((value: string) => setDark(value === 'dark'));
    initThemeToggle();
    button.click();
    expect(window.setPromptVaultTheme).toHaveBeenCalledWith('dark');
    expect(apiPatch).toHaveBeenCalledWith('/api/auth/me', { theme: 'dark' });
  });

  it('serializes rapid account saves so the latest theme wins', async () => {
    (window as unknown as { __AUTH_ENABLED__?: boolean }).__AUTH_ENABLED__ = true;
    const button = mount();
    window.setPromptVaultTheme = vi.fn((value: string) => setDark(value === 'dark'));
    initThemeToggle();

    const first = deferred<unknown>();
    const second = deferred<unknown>();
    vi.mocked(apiPatch)
      .mockImplementationOnce(() => first.promise as never)
      .mockImplementationOnce(() => second.promise as never);

    button.click();
    expect(apiPatch).toHaveBeenCalledTimes(1);
    expect(apiPatch).toHaveBeenNthCalledWith(1, '/api/auth/me', { theme: 'dark' });

    button.click();
    expect(apiPatch).toHaveBeenCalledTimes(1);
    expect(button.dataset.theme).toBe('light');

    first.resolve({});
    await vi.waitFor(() => expect(apiPatch).toHaveBeenCalledTimes(2));
    expect(apiPatch).toHaveBeenNthCalledWith(2, '/api/auth/me', { theme: 'light' });

    second.resolve({});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(apiPatch).toHaveBeenCalledTimes(2);
  });

  it('reports a failed account theme save without losing the local toggle', async () => {
    (window as unknown as { __AUTH_ENABLED__?: boolean }).__AUTH_ENABLED__ = true;
    const button = mount();
    window.setPromptVaultTheme = vi.fn((value: string) => setDark(value === 'dark'));
    const failure = new Error('offline');
    vi.mocked(apiPatch).mockRejectedValueOnce(failure);
    initThemeToggle();

    button.click();
    await vi.waitFor(() => expect(showNotification).toHaveBeenCalledWith('Error', 'error'));
    expect(reportError).toHaveBeenCalledWith('theme-toggle', 'saveTheme', failure);
    expect(button.dataset.theme).toBe('dark');
    await new Promise((resolve) => setTimeout(resolve, 0));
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
