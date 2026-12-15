/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Shared list of categories or tags with rename, recolour, merge, delete and
 * undo. Mounted on the Organize page and inside the sidebar edit dialog, so
 * both places run the same code against the same endpoints.
 */

import { APIRequestError, apiFetch, handleApiError } from '@/utils/api';
import { t, tUnsafe } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import { confirmAsync } from '@/utils/dialogs';
import { announceToScreenReader } from '@/utils/focus-management';
import { createModal } from '@/components/modal';

export type OrganizeKind = 'category' | 'tag';

export interface OrganizeItem {
  id: number;
  name: string;
  color?: string | null;
  description?: string | null;
  usage_count: number;
}

const BASE: Record<OrganizeKind, string> = {
  category: '/api/categories',
  tag: '/api/tags',
};

const DEFAULT_COLOR = '#6B7280';

export function normalizeHex(value: string | null | undefined): string {
  if (!value) return DEFAULT_COLOR;
  const trimmed = value.trim();
  const candidate = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  return /^#[0-9a-fA-F]{6}$/.test(candidate) ? candidate.toUpperCase() : DEFAULT_COLOR;
}

/** Source ids of a merge: everything selected except the chosen target. */
export function mergeSources(selected: number[], targetId: number): number[] {
  return selected.filter((id) => id !== targetId);
}

async function fetchItems(kind: OrganizeKind): Promise<OrganizeItem[]> {
  const data = await apiFetch<{ items: OrganizeItem[] }>(`${BASE[kind]}/manage`);
  return data.items ?? [];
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
  'px-3 py-1.5 text-sm font-medium rounded-lg transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-2';
const BTN_SECONDARY = `${BTN} bg-gray-200 text-gray-900 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600 disabled:opacity-50 disabled:cursor-not-allowed`;
const BTN_PRIMARY = `${BTN} bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed`;
const BTN_DANGER = `${BTN} bg-red-600 text-white hover:bg-red-700`;
const INPUT =
  'w-full px-3 py-2 text-sm border border-gray-400 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-gray-100 dark:bg-gray-900 dark:border-gray-600';

export interface OrganizerHandle {
  reload: () => Promise<void>;
  /** True once any change reached the server (the host may need to refresh). */
  readonly changed: boolean;
}

export function mountOrganizer(
  root: HTMLElement,
  kind: OrganizeKind,
  options: {
    onChange?: () => void;
    onCount?: (count: number) => void;
    /** Show the per-row details disclosure (description). */
    withDetails?: boolean;
  } = {}
): OrganizerHandle {
  let items: OrganizeItem[] = [];
  const selected = new Set<number>();
  const expanded = new Set<number>();
  let changed = false;
  const idPrefix = `organize-${kind}-${Math.random().toString(36).slice(2, 8)}`;

  const toolbar = el('div', 'flex flex-wrap items-center gap-2 mb-3');
  const mergeBtn = el('button', BTN_PRIMARY, tUnsafe('organize.merge'));
  mergeBtn.type = 'button';
  const undoBtn = el('button', BTN_SECONDARY, tUnsafe('actions.undo'));
  undoBtn.type = 'button';
  const status = el('span', 'text-sm text-gray-700 dark:text-gray-300');
  status.setAttribute('aria-live', 'polite');
  toolbar.append(mergeBtn, undoBtn, status);

  const createForm = el('form', 'flex flex-wrap items-end gap-2 mb-3');
  const createLabel = el('label', 'sr-only', tUnsafe('organize.newName'));
  const createInput = el('input', INPUT + ' sm:w-56');
  createInput.id = `${idPrefix}-new`;
  createInput.type = 'text';
  createInput.required = true;
  createInput.placeholder = tUnsafe('organize.newName');
  createLabel.htmlFor = createInput.id;
  const createBtn = el('button', BTN_PRIMARY, tUnsafe('actions.create'));
  createBtn.type = 'submit';
  createForm.append(createLabel, createInput, createBtn);

  const list = el('ul', 'divide-y divide-gray-200 dark:divide-gray-700');
  list.setAttribute(
    'aria-label',
    tUnsafe(kind === 'tag' ? 'tags.listTitle' : 'categories.listTitle')
  );
  const empty = el('p', 'text-sm text-gray-700 dark:text-gray-300 py-4', tUnsafe('organize.empty'));
  empty.hidden = true;

  root.replaceChildren(toolbar, createForm, list, empty);

  function fail(error: unknown, fallback: string): void {
    if (!(error instanceof APIRequestError)) console.error(error);
    showNotification(handleApiError(error, fallback), 'error');
  }

  function touched(): void {
    changed = true;
    options.onChange?.();
  }

  function updateToolbar(): void {
    const n = selected.size;
    mergeBtn.disabled = n < 1 || items.length < 2;
    status.textContent = n > 0 ? tUnsafe('organize.selected', { count: n }) : '';
  }

  function render(): void {
    list.replaceChildren();
    empty.hidden = items.length > 0;
    options.onCount?.(items.length);
    for (const item of items) {
      const li = el('li', 'flex flex-wrap items-center gap-3 py-2');
      const check = el('input', 'size-5 rounded text-blue-600');
      check.type = 'checkbox';
      check.id = `${idPrefix}-check-${item.id}`;
      check.checked = selected.has(item.id);
      check.setAttribute('aria-label', tUnsafe('organize.selectRow', { name: item.name }));
      check.addEventListener('change', () => {
        if (check.checked) selected.add(item.id);
        else selected.delete(item.id);
        updateToolbar();
      });

      const color = el('input', 'h-8 w-8 rounded border border-gray-300 p-0 dark:border-gray-600');
      color.type = 'color';
      color.value = normalizeHex(item.color);
      color.setAttribute('aria-label', tUnsafe('organize.recolor', { name: item.name }));
      color.addEventListener('change', () => {
        void saveColor(item, color.value.toUpperCase());
      });

      const name = el(
        'span',
        'flex-1 min-w-[8rem] text-sm font-medium text-gray-900 dark:text-gray-100',
        item.name
      );
      const usage = el(
        'span',
        'text-sm text-gray-700 dark:text-gray-300',
        tUnsafe('organize.usage', { count: item.usage_count })
      );

      const rename = el('button', BTN_SECONDARY, tUnsafe('organize.rename'));
      rename.type = 'button';
      rename.setAttribute('aria-label', tUnsafe('organize.renameRow', { name: item.name }));
      rename.addEventListener('click', () => {
        void renameItem(item);
      });

      const del = el('button', BTN_DANGER, tUnsafe('actions.delete'));
      del.type = 'button';
      del.setAttribute('aria-label', tUnsafe('organize.deleteRow', { name: item.name }));
      del.addEventListener('click', () => {
        void deleteItem(item);
      });

      li.append(check, color, name, usage);
      if (options.withDetails) li.appendChild(buildDetailsToggle(item, li));
      li.append(rename, del);
      if (options.withDetails && expanded.has(item.id)) li.appendChild(buildDetailsPanel(item));
      list.appendChild(li);
    }
    updateToolbar();
  }

  function buildDetailsToggle(item: OrganizeItem, row: HTMLElement): HTMLButtonElement {
    const toggle = el('button', BTN_SECONDARY, tUnsafe('organize.details'));
    toggle.type = 'button';
    toggle.setAttribute('aria-label', tUnsafe('organize.detailsRow', { name: item.name }));
    toggle.setAttribute('aria-expanded', String(expanded.has(item.id)));
    toggle.setAttribute('aria-controls', `${idPrefix}-details-${item.id}`);
    toggle.addEventListener('click', () => {
      const existing = row.querySelector(`#${idPrefix}-details-${item.id}`);
      if (existing) {
        existing.remove();
        expanded.delete(item.id);
        toggle.setAttribute('aria-expanded', 'false');
        return;
      }
      expanded.add(item.id);
      toggle.setAttribute('aria-expanded', 'true');
      row.appendChild(buildDetailsPanel(item));
      row.querySelector<HTMLTextAreaElement>(`#${idPrefix}-description-${item.id}`)?.focus();
    });
    return toggle;
  }

  function buildDetailsPanel(item: OrganizeItem): HTMLElement {
    const panel = el('form', 'basis-full space-y-2 pb-2');
    panel.id = `${idPrefix}-details-${item.id}`;
    const label = el(
      'label',
      'block text-sm font-medium text-gray-700 dark:text-gray-300',
      tUnsafe('organize.descriptionFor', { name: item.name })
    );
    const input = el('textarea', INPUT);
    input.id = `${idPrefix}-description-${item.id}`;
    input.rows = 2;
    input.maxLength = 500;
    input.value = item.description ?? '';
    label.htmlFor = input.id;
    const save = el('button', BTN_SECONDARY, tUnsafe('actions.save'));
    save.type = 'submit';
    panel.append(label, input, save);
    panel.addEventListener('submit', (event) => {
      event.preventDefault();
      void saveDescription(item, input.value.trim());
    });
    return panel;
  }

  async function saveDescription(item: OrganizeItem, value: string): Promise<void> {
    try {
      await apiFetch(`${BASE[kind]}/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ description: value }),
      });
      touched();
      showNotification(tUnsafe('organize.descriptionSaved', { name: item.name }), 'success');
      announceToScreenReader(tUnsafe('organize.descriptionSaved', { name: item.name }), 'polite');
      await reload();
    } catch (error) {
      fail(error, tUnsafe('organize.saveFailed'));
    }
  }

  async function reload(): Promise<void> {
    try {
      items = await fetchItems(kind);
      for (const id of Array.from(selected)) {
        if (!items.some((item) => item.id === id)) selected.delete(id);
      }
      render();
    } catch (error) {
      fail(error, tUnsafe('organize.loadFailed'));
    }
  }

  async function saveColor(item: OrganizeItem, value: string): Promise<void> {
    try {
      await apiFetch(`${BASE[kind]}/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ color: value }),
      });
      touched();
      showNotification(tUnsafe('organize.recolored', { name: item.name }), 'success');
      await reload();
    } catch (error) {
      fail(error, tUnsafe('organize.saveFailed'));
      await reload();
    }
  }

  function renameItem(item: OrganizeItem): Promise<void> {
    return new Promise<void>((resolve) => {
      const form = el('form', 'space-y-2');
      const label = el(
        'label',
        'block text-sm font-medium text-gray-700 dark:text-gray-300',
        tUnsafe('organize.newNameFor', { name: item.name })
      );
      const input = el('input', INPUT);
      input.type = 'text';
      input.id = `${idPrefix}-rename`;
      input.value = item.name;
      input.required = true;
      label.htmlFor = input.id;
      form.append(label, input);

      const done = (): void => {
        modal.close();
        modal.element.remove();
        resolve();
      };
      const submit = async (): Promise<void> => {
        const next = input.value.trim();
        if (!next || next === item.name) {
          done();
          return;
        }
        try {
          await apiFetch(`${BASE[kind]}/${item.id}`, {
            method: 'PUT',
            body: JSON.stringify({ name: next }),
          });
          done();
          touched();
          showNotification(tUnsafe('organize.renamed', { name: next }), 'success');
          await reload();
        } catch (error) {
          fail(error, tUnsafe('organize.saveFailed'));
        }
      };
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void submit();
      });

      const modal = createModal({
        title: tUnsafe('organize.rename'),
        content: form,
        size: 'sm',
        actions: [
          { label: tUnsafe('actions.cancel'), variant: 'secondary', onClick: done },
          { label: tUnsafe('actions.save'), variant: 'primary', onClick: () => void submit() },
        ],
        onClose: done,
      });
      document.body.appendChild(modal.element);
      modal.open();
      input.focus();
      input.select();
    });
  }

  async function deleteItem(item: OrganizeItem): Promise<void> {
    const confirmed = await confirmAsync({
      title: t('actions.confirmDelete') || 'Confirm',
      message: tUnsafe('organize.deleteConfirm', { name: item.name, count: item.usage_count }),
      confirmLabel: t('actions.delete') || 'Delete',
      cancelLabel: t('actions.cancel') || 'Cancel',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await apiFetch(`${BASE[kind]}/${item.id}?confirm=true&force=true`, { method: 'DELETE' });
      touched();
      showNotification(tUnsafe('organize.deleted', { name: item.name }), 'success');
      await reload();
    } catch (error) {
      fail(error, tUnsafe('organize.saveFailed'));
    }
  }

  function mergeSelected(): void {
    const ids = Array.from(selected);
    if (ids.length === 0 || items.length < 2) return;
    const chosen = items.filter((item) => selected.has(item.id));
    const defaultTarget = [...chosen].sort((a, b) => b.usage_count - a.usage_count)[0] ?? items[0];
    if (!defaultTarget) return;

    const form = el('form', 'space-y-2');
    const label = el(
      'label',
      'block text-sm font-medium text-gray-700 dark:text-gray-300',
      tUnsafe('organize.mergeTarget')
    );
    const select = el('select', INPUT);
    select.id = `${idPrefix}-merge-target`;
    label.htmlFor = select.id;
    for (const item of items) {
      const option = el('option', '', `${item.name} (${item.usage_count})`);
      option.value = String(item.id);
      option.selected = item.id === defaultTarget.id;
      select.appendChild(option);
    }
    const hint = el('p', 'text-xs text-gray-700 dark:text-gray-300');
    const refreshHint = (): void => {
      const target = Number(select.value);
      const sources = items.filter((item) => mergeSources(ids, target).includes(item.id));
      hint.textContent =
        sources.length > 0
          ? tUnsafe('organize.mergeSummary', {
              sources: sources.map((s) => s.name).join(', '),
              target: items.find((item) => item.id === target)?.name ?? '',
            })
          : tUnsafe('organize.mergeNothing');
    };
    select.addEventListener('change', refreshHint);
    refreshHint();
    form.append(label, select, hint);

    const dismiss = (): void => {
      modal.close();
      modal.element.remove();
    };
    const run = async (): Promise<void> => {
      const target = Number(select.value);
      const sources = mergeSources(ids, target);
      if (sources.length === 0) {
        showNotification(tUnsafe('organize.mergeNothing'), 'error');
        return;
      }
      try {
        await apiFetch(`${BASE[kind]}/merge`, {
          method: 'POST',
          body: JSON.stringify({ target_id: target, source_ids: sources, confirm: true }),
        });
        dismiss();
        selected.clear();
        touched();
        showNotification(tUnsafe('organize.merged'), 'success');
        announceToScreenReader(tUnsafe('organize.merged'), 'polite');
        await reload();
      } catch (error) {
        fail(error, tUnsafe('organize.saveFailed'));
      }
    };
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void run();
    });

    const modal = createModal({
      title: tUnsafe('organize.merge'),
      content: form,
      size: 'sm',
      actions: [
        { label: tUnsafe('actions.cancel'), variant: 'secondary', onClick: dismiss },
        { label: tUnsafe('actions.merge'), variant: 'primary', onClick: () => void run() },
      ],
      onClose: dismiss,
    });
    document.body.appendChild(modal.element);
    modal.open();
    select.focus();
  }

  async function undo(): Promise<void> {
    try {
      await apiFetch(`${BASE[kind]}/undo`, { method: 'POST' });
      touched();
      showNotification(tUnsafe('organize.undone'), 'success');
      announceToScreenReader(tUnsafe('organize.undone'), 'polite');
      await reload();
    } catch (error) {
      if (error instanceof APIRequestError && error.status === 404) {
        showNotification(tUnsafe('organize.nothingToUndo'), 'info');
        return;
      }
      fail(error, tUnsafe('organize.saveFailed'));
    }
  }

  mergeBtn.addEventListener('click', mergeSelected);
  undoBtn.addEventListener('click', () => {
    void undo();
  });
  createForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = createInput.value.trim();
    if (!name) return;
    void (async () => {
      try {
        await apiFetch(BASE[kind], { method: 'POST', body: JSON.stringify({ name }) });
        createInput.value = '';
        touched();
        showNotification(tUnsafe('management.createSuccess'), 'success');
        await reload();
      } catch (error) {
        fail(error, tUnsafe('organize.saveFailed'));
      }
    })();
  });

  void reload();

  return {
    reload,
    get changed() {
      return changed;
    },
  };
}
