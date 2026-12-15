/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => key), language: 'en' } }));

const apiFetch = vi.fn();
const apiGet = vi.fn();
vi.mock('@/utils/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/api')>()),
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  apiGet: (...args: unknown[]) => apiGet(...args),
}));
vi.mock('@/utils/notifications', () => ({ showNotification: vi.fn() }));

import {
  handleCheckboxChange,
  initializeBulkActions,
  isSelectionMode,
  selectedPromptIds,
  setSelectionMode,
} from '../bulk-actions';
import { getSelection, initSelection, selectByPointer } from '../library-selection';

const hidden = (id: string, className = 'hidden'): boolean =>
  document.getElementById(id)!.classList.contains(className);
const isDisabled = (id: string): boolean =>
  (document.getElementById(id) as HTMLButtonElement).disabled;
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const callbacks = {
  loadPrompts: vi.fn(async () => {}),
  loadAvailableTags: vi.fn(async () => {}),
  loadTags: vi.fn(async () => {}),
  loadCategories: vi.fn(async () => {}),
};

beforeEach(() => {
  vi.clearAllMocks();
  selectedPromptIds.clear();
  setSelectionMode(false);
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  document.body.innerHTML = `
    <button id="select-mode-btn" aria-pressed="false"></button>
    <div id="library-list-controls-default" class="flex"></div>
    <div id="bulk-actions-toolbar" class="hidden">
      <input type="checkbox" id="select-all-checkbox">
      <span id="selected-count"></span>
      <button id="bulk-tag-btn"></button>
      <button id="bulk-category-btn"></button>
      <button id="bulk-delete-btn"></button>
      <button id="clear-selection-btn"></button>
    </div>
    <ul id="prompts-list"><li class="prompt-item">
      <label class="row-check hidden"><input type="checkbox" class="prompt-checkbox" data-prompt-id="1"></label>
      <a class="row-link pl-4"></a>
    </li></ul>
    <input type="checkbox" class="prompt-checkbox" data-prompt-id="2">
    <div id="bulk-category-modal" class="hidden">
      <p id="bulk-category-description"></p>
      <select id="bulk-category-select"><option value="">none</option></select>
      <button id="cancel-bulk-category-btn"></button>
      <button id="close-bulk-category-btn"></button>
      <button id="confirm-bulk-category-btn"></button>
    </div>
    <button id="confirm-bulk-delete-btn"></button>`;
  window.history.replaceState(null, '', '/');
  initSelection('library');
  initializeBulkActions(callbacks);
});

describe('Select mode', () => {
  it('shows no checkbox until Select is clicked', () => {
    expect(isSelectionMode()).toBe(false);
    expect(hidden('select-mode-btn', 'hidden')).toBe(false);
    expect(document.querySelector('.row-check')!.classList.contains('hidden')).toBe(true);

    document.getElementById('select-mode-btn')!.click();

    expect(isSelectionMode()).toBe(true);
    expect(document.querySelector('.row-check')!.classList.contains('hidden')).toBe(false);
    expect(document.querySelector('.row-link')!.classList.contains('pl-4')).toBe(false);
    expect(document.getElementById('select-mode-btn')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('swaps the controls for the toolbar in the same slot', () => {
    setSelectionMode(true);
    expect(hidden('bulk-actions-toolbar')).toBe(false);
    expect(hidden('library-list-controls-default')).toBe(true);

    setSelectionMode(false);
    expect(hidden('bulk-actions-toolbar')).toBe(true);
    expect(hidden('library-list-controls-default')).toBe(false);
  });

  it('shows the count and enables the actions only with a selection', () => {
    setSelectionMode(true);
    expect(isDisabled('bulk-tag-btn')).toBe(true);
    expect(isDisabled('bulk-category-btn')).toBe(true);
    expect(isDisabled('bulk-delete-btn')).toBe(true);

    handleCheckboxChange(1, true);
    expect(document.getElementById('selected-count')!.textContent).toBe('bulkDelete.selectedCount');
    expect(isDisabled('bulk-tag-btn')).toBe(false);
    expect(isDisabled('bulk-category-btn')).toBe(false);
    expect(isDisabled('bulk-delete-btn')).toBe(false);
  });

  it('Done leaves the mode and drops the selection', () => {
    setSelectionMode(true);
    handleCheckboxChange(1, true);
    document.getElementById('clear-selection-btn')!.click();

    expect(isSelectionMode()).toBe(false);
    expect(selectedPromptIds.size).toBe(0);
    expect(document.querySelector<HTMLInputElement>('.prompt-checkbox')!.checked).toBe(false);
  });

  it('does not change the pane selection', () => {
    selectByPointer('2');
    setSelectionMode(true);
    handleCheckboxChange(1, true);
    expect(getSelection().ref).toBe('2');
  });
});

describe('bulk move to category', () => {
  const flushAll = async (): Promise<void> => {
    await flush();
    await flush();
  };

  async function openModal(): Promise<HTMLSelectElement> {
    apiGet.mockResolvedValueOnce({ categories: ['Dev', 'Ops'] });
    setSelectionMode(true);
    handleCheckboxChange(1, true);
    handleCheckboxChange(2, true);
    document.getElementById('bulk-category-btn')!.click();
    await flushAll();
    return document.getElementById('bulk-category-select') as HTMLSelectElement;
  }

  it('lists the existing categories after "No category"', async () => {
    const select = await openModal();
    expect(hidden('bulk-category-modal')).toBe(false);
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['', 'Dev', 'Ops']);
  });

  it('posts the selected ids and the chosen category, then reloads', async () => {
    const select = await openModal();
    select.value = 'Ops';
    apiFetch.mockResolvedValueOnce({ success: true, affected: 2 });
    document.getElementById('confirm-bulk-category-btn')!.click();
    await flushAll();

    expect(apiFetch).toHaveBeenCalledWith('/api/categories/assign-prompts', {
      method: 'POST',
      body: JSON.stringify({ prompt_ids: [1, 2], category: 'Ops' }),
    });
    expect(hidden('bulk-category-modal')).toBe(true);
    expect(selectedPromptIds.size).toBe(0);
    expect(callbacks.loadPrompts).toHaveBeenCalled();
    expect(callbacks.loadCategories).toHaveBeenCalled();
  });

  it('sends null to clear the category', async () => {
    await openModal();
    apiFetch.mockResolvedValueOnce({ success: true, affected: 2 });
    document.getElementById('confirm-bulk-category-btn')!.click();
    await flushAll();
    expect(JSON.parse(apiFetch.mock.calls[0]![1].body)).toEqual({
      prompt_ids: [1, 2],
      category: null,
    });
  });

  it('keeps the selection when the request fails', async () => {
    await openModal();
    apiFetch.mockRejectedValueOnce(new Error('boom'));
    document.getElementById('confirm-bulk-category-btn')!.click();
    await flushAll();
    expect(selectedPromptIds.size).toBe(2);
    expect(callbacks.loadPrompts).not.toHaveBeenCalled();
  });
});

describe('bulk delete', () => {
  async function deleteTicked(): Promise<void> {
    apiFetch.mockResolvedValueOnce({ operation_id: 'op' });
    handleCheckboxChange(1, true);
    document.getElementById('confirm-bulk-delete-btn')!.click();
    await flush();
  }

  it('clears the pane when the open prompt was deleted', async () => {
    selectByPointer('1');
    await deleteTicked();
    expect(getSelection().ref).toBeNull();
    expect(window.location.pathname).toBe('/');
  });

  it('keeps the pane when another prompt was deleted', async () => {
    selectByPointer('2');
    await deleteTicked();
    expect(getSelection().ref).toBe('2');
  });
});
