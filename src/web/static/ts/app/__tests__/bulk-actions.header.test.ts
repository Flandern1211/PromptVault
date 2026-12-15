/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => key), language: 'en' } }));

const apiFetch = vi.fn();
vi.mock('@/utils/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/api')>()),
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}));
vi.mock('@/utils/notifications', () => ({ showNotification: vi.fn() }));

import {
  clearSelection,
  handleCheckboxChange,
  initializeBulkActions,
  pruneSelection,
  selectedPromptIds,
} from '../bulk-actions';
import { getSelection, initSelection, selectByPointer } from '../library-selection';

const hidden = (id: string, className = 'hidden'): boolean =>
  document.getElementById(id)!.classList.contains(className);
const toolbar = (): string => document.getElementById('bulk-actions-toolbar')!.style.display;
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.clearAllMocks();
  selectedPromptIds.clear();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  document.body.innerHTML = `
    <div id="library-list-title"></div>
    <div id="library-list-controls"></div>
    <div id="bulk-actions-toolbar" style="display: none"><span id="selected-count"></span></div>
    <button id="confirm-bulk-delete-btn"></button>
    <input type="checkbox" class="prompt-checkbox" data-prompt-id="1">
    <input type="checkbox" class="prompt-checkbox" data-prompt-id="2">`;
  window.history.replaceState(null, '', '/');
  initSelection('library');
});

describe('bulk toolbar in place of the list header', () => {
  it('replaces the header while rows are ticked and gives it back after', () => {
    handleCheckboxChange(1, true);
    expect(toolbar()).toBe('flex');
    expect(hidden('library-list-controls')).toBe(true);
    // The heading stays for screen readers.
    expect(hidden('library-list-title', 'sr-only')).toBe(true);

    clearSelection();
    expect(toolbar()).toBe('none');
    expect(hidden('library-list-controls')).toBe(false);
    expect(hidden('library-list-title', 'sr-only')).toBe(false);
  });

  it('compares selection keys as strings', () => {
    selectedPromptIds.add(7);
    pruneSelection(['7', 'alpha']);
    expect([...selectedPromptIds]).toEqual([7]);
  });

  it('does not change the pane selection', () => {
    selectByPointer('2');
    handleCheckboxChange(1, true);
    expect(getSelection().ref).toBe('2');
  });
});

describe('bulk delete', () => {
  async function deleteTicked(): Promise<void> {
    apiFetch.mockResolvedValueOnce({ operation_id: 'op' });
    initializeBulkActions({
      loadPrompts: vi.fn(async () => {}),
      loadAvailableTags: vi.fn(async () => {}),
      loadTags: vi.fn(async () => {}),
    });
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
