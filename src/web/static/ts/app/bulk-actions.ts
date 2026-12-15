/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { APIRequestError, apiFetch, apiGet } from '@/utils/api';
import { t } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import { focusFirstElement } from '@/utils/focus-management';
import { HIDDEN_CLASS, guardOnlineOnly, reportAppIssue } from './shared';
import { parseTagInput } from './tag-autocomplete';
import type { BulkDeleteResponse } from '@/types/api/responses';
import { notifyTrashMove } from './trash-undo';
import { clearSelection as clearPaneSelection, getSelection } from './library-selection';

export const selectedPromptIds: Set<number> = new Set(); // Track selected prompts for bulk operations

let bulkDeleteModalTrigger: HTMLElement | null = null;
let bulkTagModalTrigger: HTMLElement | null = null;
let bulkCategoryModalTrigger: HTMLElement | null = null;

export interface BulkActionsRefreshCallbacks {
  loadPrompts: () => Promise<void>;
  loadAvailableTags: () => Promise<void>;
  loadTags: () => Promise<void>;
  /** Refreshes category counts after a bulk move. */
  loadCategories?: () => Promise<void>;
}

let selectionMode = false;

/** Checkboxes exist only while the user is in Select mode (#158). */
export function isSelectionMode(): boolean {
  return selectionMode;
}

/** Show or hide a row's checkbox; the link takes its padding back when it is hidden. */
export function applyRowSelectionMode(row: HTMLElement): void {
  row.querySelector('.row-check')?.classList.toggle(HIDDEN_CLASS, !selectionMode);
  const link = row.querySelector('.row-link');
  link?.classList.toggle('pl-4', !selectionMode);
  link?.classList.toggle('pl-1', selectionMode);
  link?.classList.toggle('lg:pl-3', selectionMode);
}

function showFlex(element: HTMLElement | null, shown: boolean): void {
  element?.classList.toggle(HIDDEN_CLASS, !shown);
  element?.classList.toggle('flex', shown);
}

/**
 * Enter or leave Select mode. The toolbar takes the slot of the sort and type
 * controls, which has one fixed height, so the list below never moves. Leaving
 * the mode drops the selection.
 */
export function setSelectionMode(on: boolean): void {
  if (!on) selectedPromptIds.clear();
  selectionMode = on;
  showFlex(document.getElementById('library-list-controls-default'), !on);
  showFlex(document.getElementById('bulk-actions-toolbar'), on);
  document.getElementById('select-mode-btn')?.setAttribute('aria-pressed', String(on));
  document.querySelectorAll<HTMLElement>('#prompts-list .prompt-item').forEach((row) => {
    applyRowSelectionMode(row);
  });
  document.querySelectorAll<HTMLInputElement>('.prompt-checkbox').forEach((checkbox) => {
    checkbox.checked = false;
  });
  updateBulkActionsUI();
  if (on) {
    document.getElementById('select-all-checkbox')?.focus();
  } else {
    document.getElementById('select-mode-btn')?.focus();
  }
}

export function initializeBulkActions(callbacks: BulkActionsRefreshCallbacks): void {
  const selectAllCheckbox = document.getElementById('select-all-checkbox');
  const bulkDeleteBtn = document.getElementById('bulk-delete-btn');
  const bulkTagBtn = document.getElementById('bulk-tag-btn');
  const clearSelectionBtn = document.getElementById('clear-selection-btn');
  const selectModeBtn = document.getElementById('select-mode-btn');
  const bulkCategoryBtn = document.getElementById('bulk-category-btn');
  const confirmBulkDeleteBtn = document.getElementById('confirm-bulk-delete-btn');
  const cancelBulkDeleteBtn = document.getElementById('cancel-bulk-delete-btn');
  const confirmBulkTagBtn = document.getElementById('confirm-bulk-tag-btn');
  const cancelBulkTagBtn = document.getElementById('cancel-bulk-tag-btn');

  if (selectAllCheckbox) {
    selectAllCheckbox.addEventListener('change', handleSelectAll);
  }

  if (bulkDeleteBtn) {
    bulkDeleteBtn.addEventListener('click', showBulkDeleteConfirmation);
  }
  if (bulkTagBtn) {
    bulkTagBtn.addEventListener('click', showBulkTagModal);
  }

  // "Done" leaves Select mode, which also drops the selection.
  clearSelectionBtn?.addEventListener('click', () => setSelectionMode(false));
  selectModeBtn?.addEventListener('click', () => setSelectionMode(!selectionMode));
  bulkCategoryBtn?.addEventListener('click', (event) => {
    void showBulkCategoryModal(event);
  });
  document.getElementById('bulk-category-select')?.addEventListener('change', updateCategoryText);
  document
    .getElementById('cancel-bulk-category-btn')
    ?.addEventListener('click', hideBulkCategoryModal);
  document
    .getElementById('close-bulk-category-btn')
    ?.addEventListener('click', hideBulkCategoryModal);
  document.getElementById('confirm-bulk-category-btn')?.addEventListener('click', () => {
    void performBulkCategoryUpdate(callbacks);
  });

  if (confirmBulkDeleteBtn) {
    confirmBulkDeleteBtn.addEventListener('click', () => {
      void performBulkDelete(callbacks);
    });
  }

  if (cancelBulkDeleteBtn) {
    cancelBulkDeleteBtn.addEventListener('click', hideBulkDeleteModal);
  }

  if (confirmBulkTagBtn) {
    confirmBulkTagBtn.addEventListener('click', () => {
      void performBulkTagUpdate(callbacks);
    });
  }

  if (cancelBulkTagBtn) {
    cancelBulkTagBtn.addEventListener('click', hideBulkTagModal);
  }
}

export function handleCheckboxChange(promptId: number, isChecked: boolean): void {
  if (isChecked) {
    selectedPromptIds.add(promptId);
  } else {
    selectedPromptIds.delete(promptId);
  }
  updateBulkActionsUI();
}

function handleSelectAll(event: Event): void {
  const target = event.target as HTMLInputElement | null;
  const isChecked = target?.checked ?? false;
  const checkboxes = document.querySelectorAll<HTMLInputElement>('.prompt-checkbox');

  checkboxes.forEach((checkbox) => {
    checkbox.checked = isChecked;
    const promptId = parseInt(checkbox.dataset.promptId || '', 10);
    if (isChecked) {
      selectedPromptIds.add(promptId);
    } else {
      selectedPromptIds.delete(promptId);
    }
  });

  updateBulkActionsUI();
}

export function updateBulkActionsUI(): void {
  const countElement = document.getElementById('selected-count') as HTMLElement | null;
  const selectAllCheckbox = document.getElementById(
    'select-all-checkbox'
  ) as HTMLInputElement | null;

  const hasSelection = selectedPromptIds.size > 0;
  if (countElement) {
    countElement.textContent = t('bulkDelete.selectedCount', { count: selectedPromptIds.size });
  }
  // Actions need a selection; the toolbar itself stays so nothing shifts.
  ['bulk-tag-btn', 'bulk-category-btn', 'bulk-delete-btn'].forEach((id) => {
    const button = document.getElementById(id) as HTMLButtonElement | null;
    if (!button) return;
    button.disabled = !hasSelection;
    button.classList.toggle('opacity-50', !hasSelection);
  });

  // Update select all checkbox state
  const allCheckboxes = document.querySelectorAll<HTMLInputElement>('.prompt-checkbox');
  const allChecked = allCheckboxes.length > 0 && selectedPromptIds.size === allCheckboxes.length;
  if (selectAllCheckbox) {
    selectAllCheckbox.checked = allChecked;
  }

  // Update selected styling on prompt items
  allCheckboxes.forEach((checkbox) => {
    const promptId = parseInt(checkbox.dataset.promptId || '', 10);
    const promptItem = checkbox.closest('.prompt-item');
    if (promptItem) {
      if (selectedPromptIds.has(promptId)) {
        promptItem.classList.add('selected');
      } else {
        promptItem.classList.remove('selected');
      }
    }
  });
}

export function clearSelection(): void {
  selectedPromptIds.clear();
  const checkboxes = document.querySelectorAll<HTMLInputElement>('.prompt-checkbox');
  checkboxes.forEach((checkbox) => (checkbox.checked = false));
  updateBulkActionsUI();
}

function showBulkDeleteConfirmation(event: Event): void {
  if (selectedPromptIds.size === 0) return;

  // Store trigger element for focus return
  bulkDeleteModalTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  const modal = document.getElementById('bulk-delete-modal');
  const countElement = document.getElementById('bulk-delete-count');
  if (countElement) {
    countElement.textContent = String(selectedPromptIds.size);
  }
  if (modal) {
    modal.classList.remove(HIDDEN_CLASS);
    // Move focus to first focusable element in modal
    focusFirstElement(modal);
  }
}

export function hideBulkDeleteModal(): void {
  const modal = document.getElementById('bulk-delete-modal');
  if (modal) {
    modal.classList.add(HIDDEN_CLASS);
  }
  // Return focus to trigger element
  if (bulkDeleteModalTrigger) {
    bulkDeleteModalTrigger.focus();
  }
}

function showBulkTagModal(): void {
  if (selectedPromptIds.size === 0) return;

  // Store trigger element for focus return
  bulkTagModalTrigger = (event as unknown as { target: HTMLElement }).target || null;
  const modal = document.getElementById('bulk-tag-modal');
  const countElement = document.getElementById('bulk-tag-count');
  if (countElement) {
    countElement.textContent = String(selectedPromptIds.size);
  }
  if (modal) {
    modal.classList.remove(HIDDEN_CLASS);
    // Move focus to first focusable element in modal
    focusFirstElement(modal);
  }
}

function hideBulkTagModal(): void {
  const modal = document.getElementById('bulk-tag-modal');
  if (modal) {
    modal.classList.add(HIDDEN_CLASS);
  }
  // Return focus to trigger element
  if (bulkTagModalTrigger) {
    bulkTagModalTrigger.focus();
  }
}

// Expose modal close handlers for inline template hooks
(
  window as typeof window & { hideBulkDeleteModal?: () => void; hideBulkTagModal?: () => void }
).hideBulkDeleteModal = hideBulkDeleteModal;
(window as typeof window & { hideBulkTagModal?: () => void }).hideBulkTagModal = hideBulkTagModal;

async function performBulkDelete(callbacks: BulkActionsRefreshCallbacks): Promise<void> {
  if (selectedPromptIds.size === 0) return;

  if (!guardOnlineOnly()) return;

  const promptIdsArray = Array.from(selectedPromptIds);

  try {
    const result = await apiFetch<BulkDeleteResponse>('/api/prompts/bulk', {
      method: 'DELETE',
      body: JSON.stringify({
        prompt_ids: promptIdsArray,
      }),
    });

    hideBulkDeleteModal();
    clearSelection();
    const open = getSelection().ref;
    if (open !== null && promptIdsArray.includes(Number(open))) clearPaneSelection();
    const refresh = async (): Promise<void> => {
      await Promise.all([
        callbacks.loadPrompts(),
        callbacks.loadAvailableTags(),
        callbacks.loadTags(),
      ]);
    };
    notifyTrashMove(result.operation_id, refresh);
    await refresh();
  } catch (error) {
    if (error instanceof APIRequestError && error.status === 422) {
      showNotification(t('trash.invalidSelection'), 'error');
      return;
    }
    showNotification(t('bulkDelete.errorMessage'), 'error');
    reportAppIssue('bulk-delete-failed', error, {
      prompt_ids: promptIdsArray,
    });
  }
}

async function performBulkTagUpdate(callbacks: BulkActionsRefreshCallbacks): Promise<void> {
  if (selectedPromptIds.size === 0) return;

  if (!guardOnlineOnly()) return;

  const addInput = document.getElementById('bulk-tag-add') as HTMLInputElement | null;
  const removeInput = document.getElementById('bulk-tag-remove') as HTMLInputElement | null;

  const addTags = parseTagInput(addInput?.value ?? '');
  const removeTags = parseTagInput(removeInput?.value ?? '');

  if (addTags.length === 0 && removeTags.length === 0) {
    showNotification(t('messages.bulkTagProvideAtLeastOne'), 'info');
    return;
  }

  try {
    await apiFetch('/api/tags/bulk-update', {
      method: 'POST',
      body: JSON.stringify({
        prompt_ids: Array.from(selectedPromptIds),
        add: addTags,
        remove: removeTags,
        confirm: true,
      }),
    });

    hideBulkTagModal();
    clearSelection();
    if (addInput) addInput.value = '';
    if (removeInput) removeInput.value = '';

    await callbacks.loadPrompts();
    await callbacks.loadAvailableTags();
    await callbacks.loadTags();

    showNotification(t('messages.bulkTagUpdateSuccess'), 'success');
  } catch (error) {
    reportAppIssue('bulk-tag-update', error, {
      promptCount: selectedPromptIds.size,
    });
    showNotification(t('messages.bulkTagUpdateFailed'), 'error');
  }
}

function updateCategoryText(): void {
  const select = document.getElementById('bulk-category-select') as HTMLSelectElement | null;
  const description = document.getElementById('bulk-category-description');
  if (!select || !description) return;
  const count = selectedPromptIds.size;
  description.textContent = select.value
    ? t('bulkCategory.description', { count, category: select.value })
    : t('bulkCategory.descriptionClear', { count });
}

async function showBulkCategoryModal(event: Event): Promise<void> {
  if (selectedPromptIds.size === 0) return;

  bulkCategoryModalTrigger =
    event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  const modal = document.getElementById('bulk-category-modal');
  const select = document.getElementById('bulk-category-select') as HTMLSelectElement | null;
  if (!modal || !select) return;

  try {
    const data = await apiGet<{ categories: string[] }>('/api/categories');
    // Keep the "No category" option (the first); rebuild the rest.
    select.querySelectorAll('option:not(:first-child)').forEach((option) => option.remove());
    (data.categories || []).forEach((name) => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      select.appendChild(option);
    });
  } catch (error) {
    reportAppIssue('bulk-category-load', error);
    showNotification(t('bulkCategory.error'), 'error');
    return;
  }

  select.value = '';
  updateCategoryText();
  modal.classList.remove(HIDDEN_CLASS);
  focusFirstElement(modal);
}

export function hideBulkCategoryModal(): void {
  document.getElementById('bulk-category-modal')?.classList.add(HIDDEN_CLASS);
  bulkCategoryModalTrigger?.focus();
}

async function performBulkCategoryUpdate(callbacks: BulkActionsRefreshCallbacks): Promise<void> {
  if (selectedPromptIds.size === 0) return;

  if (!guardOnlineOnly()) return;

  const select = document.getElementById('bulk-category-select') as HTMLSelectElement | null;
  const category = select?.value ? select.value : null;
  const count = selectedPromptIds.size;

  try {
    await apiFetch('/api/categories/assign-prompts', {
      method: 'POST',
      body: JSON.stringify({ prompt_ids: Array.from(selectedPromptIds), category }),
    });

    hideBulkCategoryModal();
    clearSelection();

    await Promise.all([
      callbacks.loadPrompts(),
      callbacks.loadAvailableTags(),
      callbacks.loadTags(),
      callbacks.loadCategories?.() ?? Promise.resolve(),
    ]);

    showNotification(t('bulkCategory.success', { count }), 'success');
  } catch (error) {
    reportAppIssue('bulk-category-update', error, { promptCount: count });
    showNotification(t('bulkCategory.error'), 'error');
  }
}
