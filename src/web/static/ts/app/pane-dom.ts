/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Shared DOM pieces of the reading pane (014-library-reading-pane): buttons,
 * icons, the heading, the Back control and the labels of an item. Everything
 * is built with createElement/textContent.
 */

import type { ItemResponse } from '@/types';
import { getCurrentLanguage, t } from '@/utils/i18n';
import { createPill, parseTimestamp } from './list-row';

export const FOCUS_RING =
  'focus:outline-none focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[#4a90e2]';
export const PRIMARY_BUTTON = `inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 lg:min-h-10 ${FOCUS_RING}`;
export const GRAY_BUTTON = `inline-flex min-h-11 items-center justify-center rounded-md bg-gray-200 px-4 text-sm font-medium text-gray-900 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600 lg:min-h-10 ${FOCUS_RING}`;
export const STAR_PATH =
  'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9 6.75 19.6l1-5.8L3.5 9.7l5.9-.9z';
export const ICONS = {
  nothing: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  notFound: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9.5 9.5a2.5 2.5 0 015 0c0 1.7-2.5 2-2.5 4M12 17h.01',
  back: 'M15 5l-7 7 7 7',
  copy: 'M9 8h10a1 1 0 011 1v10a1 1 0 01-1 1H9a1 1 0 01-1-1V9a1 1 0 011-1zM16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  replace: 'M4 12a8 8 0 0113.7-5.6L20 9M20 4v5h-5M20 12a8 8 0 01-13.7 5.6L4 15M4 20v-5h5',
} as const;

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(className: string, label?: string): HTMLButtonElement {
  const node = element('button', className, label);
  node.type = 'button';
  return node;
}

export function icon(path: string, className: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.appendChild(shape);
  return svg;
}

export function heading(className: string, text: string): HTMLHeadingElement {
  // The outline is inset: the full-screen heading reaches the screen edges.
  const title = element(
    'h2',
    `pane-title focus:outline-none focus-visible:outline-3 focus-visible:outline-solid focus-visible:-outline-offset-3 focus-visible:outline-[#4a90e2] ${className}`,
    text
  );
  title.tabIndex = -1;
  title.dataset.paneFocus = 'title';
  return title;
}

/** The Back control of the full-screen pane, below `lg` only. */
export function backButton(viewTitle: string, onBack: () => void): HTMLButtonElement {
  const back = button(
    `pane-back mr-auto inline-flex h-11 min-w-11 items-center gap-1 rounded-md pl-1 pr-3 text-[0.9375rem] font-medium text-gray-900 dark:text-gray-100 lg:hidden ${FOCUS_RING}`
  );
  back.dataset.paneFocus = 'back';
  back.setAttribute('aria-label', t('library.pane.back', { view: viewTitle }));
  back.append(icon(ICONS.back, 'h-6 w-6'), element('span', '', viewTitle));
  back.addEventListener('click', onBack);
  return back;
}

export const BACK_BAR_CLASS =
  'flex h-15 shrink-0 items-center gap-2 border-b border-gray-200 bg-white px-2 dark:border-gray-700 dark:bg-gray-800 lg:hidden';

export function formatDateTime(value: string | null | undefined): string | null {
  const date = parseTimestamp(value);
  if (!date) return null;
  return new Intl.DateTimeFormat(getCurrentLanguage() || 'en', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/** Category and tag pills. */
export function createLabels(prompt: ItemResponse): HTMLDivElement {
  const labels = element('div', 'pane-labels mt-3 flex flex-wrap items-center gap-1.5 text-sm');
  if (prompt.category) {
    labels.appendChild(createPill('category', prompt.category, prompt.category_color));
  }
  for (const tag of prompt.tags ?? []) {
    const pill = createPill('tag', tag, prompt.tag_colors?.[tag]);
    pill.classList.add('[overflow-wrap:anywhere]');
    labels.appendChild(pill);
  }
  return labels;
}

export function setFavoriteState(control: HTMLElement, isFavorite: boolean): void {
  control.setAttribute('aria-pressed', String(isFavorite));
  const label = isFavorite ? t('actions.removeFavorite') : t('actions.addFavorite');
  control.setAttribute('aria-label', label);
  control.title = label;
  control.querySelector('svg')?.classList.toggle('fill-amber-500', isFavorite);
}
