/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Type badge of an item (011-skill-packages), used by the library rows, the
 * reading pane and the skill detail view.
 */

import { t } from '@/utils/i18n';

export function createTypeBadge(itemType: 'prompt' | 'skill'): HTMLSpanElement {
  const badge = document.createElement('span');
  badge.dataset.itemType = itemType;
  badge.className =
    itemType === 'skill'
      ? 'type-badge px-2 py-0.5 text-xs font-semibold rounded-full bg-raised text-ink-2 dark:bg-canvas dark:text-ink-2'
      : 'type-badge px-2 py-0.5 text-xs font-semibold rounded-full bg-raised text-ink-2 dark:bg-canvas dark:text-ink';
  badge.textContent = t(`skills.badge.${itemType}`);
  return badge;
}

/** Makes versioning visible even before a version number is loaded. */
export function createVersionBadge(currentVersion?: number | null): HTMLSpanElement {
  const badge = document.createElement('span');
  badge.dataset.itemType = 'skill-version';
  badge.className =
    'version-badge px-2 py-0.5 text-xs font-semibold rounded-full bg-accent-soft text-accent-strong dark:bg-accent-soft dark:text-accent-strong';
  badge.textContent =
    typeof currentVersion === 'number' && currentVersion > 0
      ? t('skills.versions.badge', { number: currentVersion })
      : t('skills.versions.versioned');
  return badge;
}
