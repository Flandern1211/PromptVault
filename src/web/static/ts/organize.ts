/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import '../css/tailwind-globals.css';
import { initI18n, updateStaticTranslations } from '@/utils/i18n';
import { initSecondaryNav } from '@/utils/secondary-nav';
import { mountOrganizer } from './organize/organizer';

function mount(kind: 'category' | 'tag', rootId: string, countId: string): void {
  const root = document.getElementById(rootId);
  const count = document.getElementById(countId);
  if (!root) return;
  mountOrganizer(root, kind, {
    onCount: (n) => {
      if (count) count.textContent = String(n);
    },
  });
}

initI18n(() => {
  try {
    updateStaticTranslations();
    initSecondaryNav({ component: 'organize', requireAuth: true });
    mount('category', 'organize-categories', 'organize-categories-count');
    mount('tag', 'organize-tags', 'organize-tags-count');
  } catch (error) {
    console.error('Failed to initialize Organize page', error);
  }
});
