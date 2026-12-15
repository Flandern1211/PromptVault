/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * JSON export and import for one kind on the Organize page. The file format
 * and endpoints are the ones the old manage pages used.
 */

import { APIRequestError, apiFetch, handleApiError } from '@/utils/api';
import { tUnsafe } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import type { OrganizeKind } from './organizer';

const BASE: Record<OrganizeKind, string> = {
  category: '/api/categories',
  tag: '/api/tags',
};

const FILE_NAME: Record<OrganizeKind, string> = {
  category: 'categories.json',
  tag: 'tags.json',
};

interface ImportRow {
  name: string;
  description?: string | null;
  color?: string | null;
  sort_order?: number | null;
  parent_tag_id?: number | null;
}

/** Keep only the fields the importer accepts, dropping nulls. */
export function toImportItems(kind: OrganizeKind, parsed: { items?: ImportRow[] }): object[] {
  return (parsed.items ?? []).map((item) => ({
    name: item.name,
    description: item.description ?? undefined,
    color: item.color ?? undefined,
    ...(kind === 'category'
      ? { sort_order: item.sort_order ?? undefined }
      : { parent_tag_id: item.parent_tag_id ?? undefined }),
  }));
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

export function mountTools(
  root: HTMLElement,
  kind: OrganizeKind,
  options: { onImported?: () => void } = {}
): void {
  const prefix = `organize-tools-${kind}`;

  function fail(error: unknown, fallback: string): void {
    if (!(error instanceof APIRequestError)) console.error(error);
    showNotification(handleApiError(error, fallback), 'error');
  }

  const exportBtn = el('button', BTN, tUnsafe('organize.exportJson'));
  exportBtn.type = 'button';

  const form = el('form', 'flex flex-wrap items-end gap-2');
  const label = el(
    'label',
    'block text-sm font-medium text-gray-700 dark:text-gray-300',
    tUnsafe('organize.importFile')
  );
  const file = el('input', 'block text-sm text-gray-900 dark:text-gray-100');
  file.type = 'file';
  file.accept = 'application/json,.json';
  file.id = `${prefix}-file`;
  label.htmlFor = file.id;
  const importBtn = el('button', BTN, tUnsafe('organize.importJson'));
  importBtn.type = 'submit';
  const fileWrap = el('div', 'space-y-1');
  fileWrap.append(label, file);
  form.append(fileWrap, importBtn);

  root.replaceChildren(exportBtn, form);
  root.classList.add('space-y-3');

  exportBtn.addEventListener('click', () => {
    void (async () => {
      try {
        const data = await apiFetch<{ items: unknown[] }>(`${BASE[kind]}/export`);
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = FILE_NAME[kind];
        anchor.click();
        URL.revokeObjectURL(url);
        showNotification(tUnsafe('management.exportSuccess'), 'success');
      } catch (error) {
        fail(error, tUnsafe('organize.exportFailed'));
      }
    })();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const chosen = file.files?.[0];
    if (!chosen) {
      showNotification(tUnsafe('management.importSelectFile'), 'error');
      file.focus();
      return;
    }
    void (async () => {
      try {
        const parsed = JSON.parse(await chosen.text()) as { items?: ImportRow[] };
        await apiFetch(`${BASE[kind]}/import`, {
          method: 'POST',
          body: JSON.stringify({ items: toImportItems(kind, parsed) }),
        });
        file.value = '';
        showNotification(tUnsafe('management.importSuccess'), 'success');
        options.onImported?.();
      } catch (error) {
        fail(error, tUnsafe('organize.importFailed'));
      }
    })();
  });
}
