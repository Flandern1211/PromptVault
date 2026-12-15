/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { t } from '@/utils/i18n';

const STORAGE_KEY = 'promptvault.libraryDensity';

export type LibraryDensity = 'comfortable' | 'compact';

function storedDensity(): LibraryDensity | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === 'compact' || value === 'comfortable' ? value : null;
  } catch {
    return null;
  }
}

/** Restore the viewer's density as soon as the library markup is parsed. */
export function restoreLibraryDensity(root: ParentNode = document): void {
  const layout =
    root instanceof HTMLElement && root.id === 'library-layout'
      ? root
      : root.querySelector<HTMLElement>('#library-layout');
  if (!layout) return;
  layout.dataset.density = storedDensity() ?? 'comfortable';
}

/** Restore the viewer's density before rows are rendered, without a layout shift. */
export function initLibraryDensity(): void {
  const root = document.getElementById('library-layout');
  if (!root) return;
  restoreLibraryDensity(root);
  const button = document.getElementById('library-density-toggle');
  if (!button) return;
  const sync = (): void => {
    const compact = root.dataset.density === 'compact';
    const label = t('library.density.compact');
    button.setAttribute('aria-pressed', String(compact));
    button.setAttribute('aria-label', label);
    button.title = label;
    button.querySelector('[data-density-label]')?.replaceChildren(document.createTextNode(label));
  };
  sync();
  document.addEventListener('translations-updated', sync);
  button.addEventListener('click', () => {
    root.dataset.density = root.dataset.density === 'compact' ? 'comfortable' : 'compact';
    try {
      window.localStorage.setItem(STORAGE_KEY, root.dataset.density ?? 'comfortable');
    } catch {
      // Density still applies for this page when storage is unavailable.
    }
    sync();
  });
}
