/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: {
    t: vi.fn((key: string, options?: Record<string, unknown>) => {
      if (options?.count !== undefined && options?.total !== undefined) {
        return `${key}:${String(options.count)}/${String(options.total)}`;
      }
      if (options?.count !== undefined) return `${key}:${String(options.count)}`;
      const value = options?.term ?? options?.category ?? options?.tag;
      return value === undefined ? key : `${key}:${String(value)}`;
    }),
    language: 'en',
  },
}));

const apiGet = vi.fn();
vi.mock('@/utils/api', () => ({ apiGet: (...args: unknown[]) => apiGet(...args) }));

import { searchState } from '../prompt-filters';
import { loadMorePrompts, loadPrompts, promptCache } from '../prompt-list';

const hidden = (id: string): boolean => document.getElementById(id)!.classList.contains('hidden');
const text = (id: string): string => document.getElementById(id)!.textContent ?? '';

const item = (id: number) => ({
  id,
  title: `Prompt ${id}`,
  prompt: 'body',
  category: '',
  tags: [],
  note: '',
  favorite: false,
});

const page = (ids: number[], hasNext: boolean, total: number) => ({
  prompts: Object.fromEntries(ids.map((id) => [String(id), item(id)])),
  has_next: hasNext,
  total_count: total,
});

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(searchState, {
    searchTerm: '',
    category: 'all',
    tag: 'all',
    favorites: false,
    sharedWithMe: false,
    caseSensitive: false,
    partial: false,
    itemType: 'all',
  });
  document.body.innerHTML = `
    <div id="prompts-empty-state" class="hidden"></div>
    <div id="search-empty-state" class="hidden">
      <h2 id="search-empty-title"></h2><p id="search-empty-filters"></p>
    </div>
    <ul id="prompts-list"></ul>
    <div id="load-more-container" class="hidden">
      <button id="load-more-btn" type="button"></button>
    </div>
    <div id="load-more-error" class="hidden"></div>
    <div id="page-size-control">
      <p id="list-count-status" class="hidden"></p>
    </div>`;
});

describe('browse pagination status and load-more', () => {
  it('shows how many of the total are loaded after the first page', async () => {
    apiGet.mockResolvedValueOnce(page([1, 2], true, 60));
    await loadPrompts();

    expect(hidden('list-count-status')).toBe(false);
    expect(text('list-count-status')).toBe('search.resultsCountWithTotal:2/60');
    expect(hidden('load-more-container')).toBe(false);
  });

  it('updates the count as the next page is appended', async () => {
    apiGet.mockResolvedValueOnce(page([1, 2], true, 4));
    await loadPrompts();
    apiGet.mockResolvedValueOnce(page([3, 4], false, 4));
    await loadMorePrompts();

    expect(Object.keys(promptCache)).toEqual(['1', '2', '3', '4']);
    expect(text('list-count-status')).toBe('search.resultsCount:4');
    expect(hidden('load-more-container')).toBe(true);
  });

  it('reveals a retry message when the next page fails, and keeps the list', async () => {
    apiGet.mockResolvedValueOnce(page([1], true, 3));
    await loadPrompts();
    apiGet.mockRejectedValueOnce(new Error('network'));
    await loadMorePrompts();

    expect(hidden('load-more-error')).toBe(false);
    expect(Object.keys(promptCache)).toEqual(['1']);
  });

  it('clears the retry message once a later page succeeds', async () => {
    apiGet.mockResolvedValueOnce(page([1], true, 3));
    await loadPrompts();
    apiGet.mockRejectedValueOnce(new Error('network'));
    await loadMorePrompts();
    apiGet.mockResolvedValueOnce(page([2], true, 3));
    await loadMorePrompts();

    expect(hidden('load-more-error')).toBe(true);
    expect(Object.keys(promptCache)).toEqual(['1', '2']);
  });

  it('hides the browse count during search, which reports its own results', async () => {
    apiGet.mockResolvedValueOnce(page([1], false, 1));
    await loadPrompts();
    expect(hidden('list-count-status')).toBe(false);

    Object.assign(searchState, { searchTerm: 'onboarding' });
    apiGet.mockResolvedValueOnce(page([1], false, 1));
    await loadPrompts();
    expect(hidden('list-count-status')).toBe(true);
  });
});
