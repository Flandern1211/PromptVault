/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initLibraryDensity, restoreLibraryDensity } from '../library-density';

vi.mock('@/utils/i18n', () => ({ t: (key: string) => key }));

function render(): { root: HTMLElement; button: HTMLButtonElement } {
  document.body.innerHTML = `
    <div id="library-layout">
      <button id="library-density-toggle"><span data-density-label></span></button>
    </div>`;
  const root = document.getElementById('library-layout') as HTMLElement;
  const button = document.getElementById('library-density-toggle') as HTMLButtonElement;
  initLibraryDensity();
  return { root, button };
}

describe('library density', () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, String(value)),
        clear: () => values.clear(),
      },
    });
  });

  it('defaults to comfortable and toggles to compact', () => {
    const { root, button } = render();
    expect(root.dataset.density).toBe('comfortable');
    button.click();
    expect(root.dataset.density).toBe('compact');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('library.density.compact');
    expect(button.textContent).toContain('library.density.compact');
    button.click();
    expect(root.dataset.density).toBe('comfortable');
  });

  it('restores a saved preference', () => {
    window.localStorage.setItem('promptvault.libraryDensity', 'compact');
    expect(render().root.dataset.density).toBe('compact');
  });

  it('restores density before event wiring', () => {
    window.localStorage.setItem('promptvault.libraryDensity', 'compact');
    document.body.innerHTML = '<div id="library-layout"></div>';
    const root = document.getElementById('library-layout') as HTMLElement;

    restoreLibraryDensity();

    expect(root.dataset.density).toBe('compact');
  });

  it('keeps the toggle name stable while its pressed state changes', () => {
    const { root, button } = render();
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('library.density.compact');
    button.click();
    expect(root.dataset.density).toBe('compact');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('library.density.compact');
  });

  it('updates its accessible name after a language change', () => {
    const { button } = render();
    button.click();
    document.dispatchEvent(new Event('translations-updated'));
    expect(button.getAttribute('aria-label')).toBe('library.density.compact');
    expect(button.textContent).toContain('library.density.compact');
  });

  it('still toggles when storage is unavailable', () => {
    const spy = vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setSpy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { root, button } = render();
    button.click();
    expect(root.dataset.density).toBe('compact');
    spy.mockRestore();
    setSpy.mockRestore();
  });
});
