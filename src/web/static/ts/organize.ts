/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import '../css/tailwind-globals.css';
import { initI18n, updateStaticTranslations } from '@/utils/i18n';
import { initSecondaryNav } from '@/utils/secondary-nav';
import { mountOrganizer } from './organize/organizer';
import { mountHealth, type HealthHandle } from './organize/health';
import { mountTools } from './organize/tools';
import { focusSectionFromHash } from './organize/anchors';

type Kind = 'category' | 'tag';

const HEALTH: Partial<Record<Kind, HealthHandle>> = {};

function mount(kind: Kind, rootId: string, countId: string): void {
  const root = document.getElementById(rootId);
  const count = document.getElementById(countId);
  if (!root) return;
  const organizer = mountOrganizer(root, kind, {
    withDetails: true,
    onChange: () => {
      void HEALTH[kind]?.reload();
    },
    onCount: (n) => {
      if (count) count.textContent = String(n);
    },
  });
  const healthRoot = document.getElementById(
    `organize-health-${kind === 'tag' ? 'tags' : 'categories'}`
  );
  if (healthRoot)
    HEALTH[kind] = mountHealth(healthRoot, kind, { onChange: () => void organizer.reload() });
  const toolsRoot = document.getElementById(
    `organize-tools-${kind === 'tag' ? 'tags' : 'categories'}`
  );
  if (toolsRoot) {
    mountTools(toolsRoot, kind, {
      onImported: () => {
        void organizer.reload();
        void HEALTH[kind]?.reload();
      },
    });
  }
}

initI18n(() => {
  try {
    updateStaticTranslations();
    initSecondaryNav({ component: 'organize', requireAuth: true });
    mount('category', 'organize-categories', 'organize-categories-count');
    mount('tag', 'organize-tags', 'organize-tags-count');
    focusSectionFromHash(window.location.hash);
    window.addEventListener('hashchange', () => focusSectionFromHash(window.location.hash));
  } catch (error) {
    console.error('Failed to initialize Organize page', error);
  }
});
