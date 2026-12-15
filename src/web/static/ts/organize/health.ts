/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Health checks for one kind on the Organize page: items no prompt uses, and
 * prompts that have no category (or no tag) with an inline assign control.
 */

import { APIRequestError, apiFetch, handleApiError } from '@/utils/api';
import { tUnsafe } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import { announceToScreenReader } from '@/utils/focus-management';
import type { OrganizeKind } from './organizer';

interface NamedItem {
  id: number;
  name: string;
}

interface PromptRef {
  id: number;
  title: string;
}

const UNUSED_URL: Record<OrganizeKind, string> = {
  category: '/api/categories/unused',
  tag: '/api/tags/orphans',
};

const MISSING_URL: Record<OrganizeKind, string> = {
  category: '/api/categories/orphans/details',
  tag: '/api/tags/orphan-prompts/details',
};

/** Rows shown before the "Show more" control. */
export const HEALTH_PAGE_SIZE = 10;

/** Tag names typed as "a, b ,c" become a clean list without blanks or repeats. */
export function parseTagNames(value: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const raw of value.split(',')) {
    const name = raw.trim();
    const key = name.toLowerCase();
    if (name && !seen.has(key)) {
      seen.add(key);
      names.push(name);
    }
  }
  return names;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const BTN =
  'px-3 py-1.5 text-sm font-medium rounded-lg transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-2 bg-gray-200 text-gray-900 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600 disabled:opacity-50 disabled:cursor-not-allowed';
const INPUT =
  'w-full px-3 py-2 text-sm border border-gray-400 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-gray-100 dark:bg-gray-900 dark:border-gray-600';

export interface HealthHandle {
  reload: () => Promise<void>;
}

export function mountHealth(
  root: HTMLElement,
  kind: OrganizeKind,
  options: { onChange?: () => void } = {}
): HealthHandle {
  const prefix = `organize-health-${kind}-${Math.random().toString(36).slice(2, 8)}`;
  const plural = kind === 'tag' ? 'Tags' : 'Categories';

  const unusedHeading = el('h4', 'text-sm font-semibold text-gray-900 dark:text-gray-100');
  const unusedList = el('ul', 'text-sm text-gray-700 dark:text-gray-300 flex flex-wrap gap-2');
  const unusedEmpty = el('p', 'text-sm text-gray-700 dark:text-gray-300');
  const missingHeading = el('h4', 'text-sm font-semibold text-gray-900 dark:text-gray-100 mt-4');
  const missingList = el('ul', 'divide-y divide-gray-200 dark:divide-gray-700');
  const missingEmpty = el('p', 'text-sm text-gray-700 dark:text-gray-300');
  const more = el('button', BTN + ' mt-2', tUnsafe('organize.showMore'));
  more.type = 'button';
  more.hidden = true;
  root.replaceChildren(
    unusedHeading,
    unusedList,
    unusedEmpty,
    missingHeading,
    missingList,
    missingEmpty,
    more
  );

  let missing: PromptRef[] = [];
  let shown = HEALTH_PAGE_SIZE;
  let categoryNames: string[] = [];

  function fail(error: unknown, fallback: string): void {
    if (!(error instanceof APIRequestError)) console.error(error);
    showNotification(handleApiError(error, fallback), 'error');
  }

  function renderUnused(items: NamedItem[]): void {
    unusedHeading.textContent = tUnsafe(`organize.unused${plural}`, { count: items.length });
    unusedList.replaceChildren(
      ...items.map((item) =>
        el('li', 'px-2 py-0.5 border border-gray-300 rounded-full dark:border-gray-600', item.name)
      )
    );
    unusedEmpty.hidden = items.length > 0;
    unusedEmpty.textContent = tUnsafe('organize.noneUnused');
  }

  function renderMissing(): void {
    missingHeading.textContent = tUnsafe(
      kind === 'tag' ? 'organize.untaggedPrompts' : 'organize.uncategorizedPrompts',
      { count: missing.length }
    );
    missingEmpty.hidden = missing.length > 0;
    missingEmpty.textContent = tUnsafe('organize.nonePrompts');
    missingList.replaceChildren(...missing.slice(0, shown).map(buildMissingRow));
    more.hidden = missing.length <= shown;
  }

  function buildMissingRow(prompt: PromptRef): HTMLElement {
    const title = prompt.title?.trim() || tUnsafe('management.untitledPrompt');
    const li = el('li', 'py-2');
    const form = el('form', 'flex flex-wrap items-end gap-2');
    form.appendChild(
      el(
        'span',
        'flex-1 min-w-[10rem] text-sm text-gray-900 dark:text-gray-100',
        `#${prompt.id} — ${title}`
      )
    );
    const label = el(
      'label',
      'sr-only',
      tUnsafe(kind === 'tag' ? 'organize.assignTagsFor' : 'organize.assignCategoryFor', { title })
    );
    let field: HTMLInputElement | HTMLSelectElement;
    if (kind === 'category') {
      const select = el('select', INPUT + ' sm:w-56');
      select.appendChild(el('option', '', tUnsafe('organize.chooseCategory')));
      (select.firstChild as HTMLOptionElement).value = '';
      for (const name of categoryNames) {
        const option = el('option', '', name);
        option.value = name;
        select.appendChild(option);
      }
      field = select;
    } else {
      const input = el('input', INPUT + ' sm:w-56');
      input.type = 'text';
      input.placeholder = tUnsafe('organize.tagsPlaceholder');
      field = input;
    }
    field.id = `${prefix}-field-${prompt.id}`;
    label.htmlFor = field.id;
    const button = el('button', BTN, tUnsafe('organize.assign'));
    button.type = 'submit';
    form.append(label, field, button);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void assign(prompt, field.value);
    });
    li.appendChild(form);
    return li;
  }

  async function assign(prompt: PromptRef, value: string): Promise<void> {
    try {
      if (kind === 'category') {
        const category = value.trim();
        if (!category) {
          showNotification(tUnsafe('organize.chooseCategory'), 'error');
          return;
        }
        await apiFetch('/api/categories/assign-orphans', {
          method: 'POST',
          body: JSON.stringify({ prompt_ids: [prompt.id], category, confirm: true }),
        });
      } else {
        const names = parseTagNames(value);
        if (names.length === 0) {
          showNotification(tUnsafe('organize.tagsPlaceholder'), 'error');
          return;
        }
        await apiFetch('/api/tags/bulk-update', {
          method: 'POST',
          body: JSON.stringify({ prompt_ids: [prompt.id], add: names, remove: [], confirm: true }),
        });
      }
      options.onChange?.();
      showNotification(tUnsafe('organize.assigned'), 'success');
      announceToScreenReader(tUnsafe('organize.assigned'), 'polite');
      await reload();
    } catch (error) {
      fail(error, tUnsafe('organize.saveFailed'));
    }
  }

  async function reload(): Promise<void> {
    try {
      const [unused, missingData] = await Promise.all([
        apiFetch<{ items: NamedItem[] }>(UNUSED_URL[kind]),
        apiFetch<{ items: PromptRef[] }>(MISSING_URL[kind]),
      ]);
      if (kind === 'category') {
        const all = await apiFetch<{ items: NamedItem[] }>('/api/categories/manage');
        categoryNames = (all.items ?? []).map((item) => item.name);
      }
      missing = missingData.items ?? [];
      renderUnused(unused.items ?? []);
      renderMissing();
    } catch (error) {
      fail(error, tUnsafe('organize.loadFailed'));
    }
  }

  more.addEventListener('click', () => {
    shown += HEALTH_PAGE_SIZE;
    renderMissing();
  });

  void reload();
  return { reload };
}
