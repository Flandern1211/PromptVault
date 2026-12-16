/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: {
    t: vi.fn((key: string, options?: Record<string, unknown>) => {
      const value = options?.term ?? options?.category ?? options?.tag;
      return value === undefined ? key : `${key}:${String(value)}`;
    }),
    language: 'en',
  },
}));

const apiGet = vi.fn();
vi.mock('@/utils/api', () => ({ apiGet: (...args: unknown[]) => apiGet(...args) }));

import { searchState } from '../prompt-filters';
import { selectedPromptIds } from '../bulk-actions';
import {
  loadMorePrompts,
  loadPrompts,
  promptCache,
  removeListItem,
  setListRenderedCallback,
  updateListItem,
} from '../prompt-list';

/** Ids of the rows on screen, in document order. */
const listRowIds = (): string[] =>
  Array.from(
    document.querySelectorAll<HTMLElement>('#prompts-list .prompt-item'),
    (row) => row.dataset.id ?? ''
  );

const rendered = vi.fn();
setListRenderedCallback(rendered);

const hidden = (id: string): boolean => document.getElementById(id)!.classList.contains('hidden');
const text = (id: string): string => document.getElementById(id)!.textContent ?? '';

const item = (id: number) => ({
  id,
  title: `Prompt ${id}`,
  preview: 'body',
  category: '',
  tags: [],
  note: '',
  favorite: false,
});

async function load(ids: number[]): Promise<void> {
  apiGet.mockResolvedValueOnce({
    prompts: Object.fromEntries(ids.map((id) => [String(id), item(id)])),
    has_next: false,
    total_count: ids.length,
  });
  await loadPrompts();
}

beforeEach(() => {
  vi.clearAllMocks();
  selectedPromptIds.clear();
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
    <input type="checkbox" id="select-all-checkbox" />
    <ul id="prompts-list"></ul>`;
});

describe('bulk selection after a refresh', () => {
  it('drops ids that the refreshed query no longer contains', async () => {
    await load([1, 2]);
    selectedPromptIds.add(1).add(2);

    await load([2]);

    expect([...selectedPromptIds]).toEqual([2]);
    expect(
      (document.getElementById('select-all-checkbox') as HTMLInputElement | null)?.checked
    ).toBe(true);
  });
});

describe('browse rendering', () => {
  it('keeps the server order without a second renderer or client comparator', async () => {
    apiGet.mockResolvedValueOnce({
      prompts: {
        '1': { ...item(1), updated_at: '2026-01-01T00:00:00Z' },
        '2': { ...item(2), updated_at: '2026-02-01T00:00:00Z' },
      },
      order: ['1', '2'],
      has_next: false,
      total_count: 2,
    });

    await loadPrompts();

    expect(listRowIds()).toEqual(['1', '2']);
  });
});

describe('date bands on daylight-saving days', () => {
  // A spring-forward day is 23 hours long; a fixed 86 400 000 ms window would
  // push its first hour a band too far back.
  const DST_DAY = new Date(2026, 2, 29, 0, 30); // 29 March 2026, Europe

  it('counts calendar days, not elapsed milliseconds', async () => {
    const now = DST_DAY;
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 15);
    apiGet.mockResolvedValueOnce({
      prompts: {
        '2': { ...item(2), updated_at: now.toISOString() },
        '1': { ...item(1), updated_at: yesterday.toISOString() },
      },
      order: ['2', '1'],
      has_next: false,
      total_count: 2,
    });
    await loadPrompts();
    vi.useRealTimers();
    const labels = Array.from(
      document.querySelectorAll('#prompts-list .prompt-group-label h2'),
      (heading) => heading.textContent
    );
    expect(labels).toEqual(['library.group.today', 'library.group.yesterday']);
  });
});

describe('list states', () => {
  it('shows the view empty state when the view has no items', async () => {
    await load([]);
    expect(hidden('prompts-empty-state')).toBe(false);
    expect(hidden('search-empty-state')).toBe(true);
    expect(rendered).toHaveBeenLastCalledWith(true);
  });

  it('names the search, category and tag behind an empty result', async () => {
    Object.assign(searchState, { searchTerm: 'onboarding', category: 'HR', tag: 'draft' });
    await load([]);
    expect(hidden('search-empty-state')).toBe(false);
    expect(hidden('prompts-empty-state')).toBe(true);
    expect(text('search-empty-filters')).toBe(
      'search.filter.search:onboarding, search.filter.category:HR, search.filter.tag:draft'
    );
    expect(rendered).toHaveBeenLastCalledWith(false);
  });

  it('shows Load more only under a list that has rows', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div id="load-more-container" class="hidden"><button id="load-more-btn"></button></div>'
    );
    // Empty result: nothing to load, even though the server says there is more.
    apiGet.mockResolvedValueOnce({ prompts: {}, has_next: true, total_count: 0 });
    await loadPrompts();
    expect(hidden('search-empty-state')).toBe(true);
    expect(hidden('prompts-empty-state')).toBe(false);
    expect(hidden('load-more-container')).toBe(true);

    // Rows arrive: the control comes back with them.
    apiGet.mockResolvedValueOnce({
      prompts: { '1': item(1) },
      order: ['1'],
      has_next: true,
      total_count: 5,
    });
    await loadPrompts();
    expect(hidden('load-more-container')).toBe(false);
  });

  it('renders one row per item', async () => {
    await load([1, 2]);
    expect(document.querySelectorAll('#prompts-list .prompt-item')).toHaveLength(2);
    expect(rendered).toHaveBeenLastCalledWith(false);
  });

  it('removes an item that is gone, falling back to the empty state', async () => {
    await load([1]);
    removeListItem('1');
    expect(promptCache['1']).toBeUndefined();
    expect(hidden('prompts-empty-state')).toBe(false);
    removeListItem('1');
  });

  it('redraws one row after a favourite toggle, keeping focus', async () => {
    await load([1, 2]);
    document.querySelector<HTMLElement>('.row-link')!.focus();
    updateListItem('1', { favorite: true });
    const first = document.querySelector('#prompts-list .prompt-item')!;
    expect(first.querySelector('.row-favorite')).not.toBeNull();
    expect(document.activeElement).toBe(first.querySelector('.row-link'));
    updateListItem('9', { favorite: true });
  });

  it('groups rows by when they were last updated', async () => {
    const now = new Date();
    const daysAgo = (days: number): string =>
      new Date(now.getTime() - days * 86_400_000).toISOString();
    apiGet.mockResolvedValueOnce({
      prompts: {
        // Deliberately not newest-first: browse mode sorts before grouping.
        '3': { ...item(3), updated_at: daysAgo(90) },
        '1': { ...item(1), updated_at: daysAgo(0) },
        '2': { ...item(2), updated_at: daysAgo(3) },
      },
      has_next: false,
      total_count: 3,
    });
    await loadPrompts();
    const labels = Array.from(
      document.querySelectorAll('#prompts-list .prompt-group-label h2'),
      (heading) => heading.textContent
    );
    expect(labels).toEqual(['library.group.today', 'library.group.week', 'library.group.older']);
  });

  it('puts rows with no update date in the last band, where the server put them', async () => {
    const now = new Date();
    const daysAgo = (days: number): string =>
      new Date(now.getTime() - days * 86_400_000).toISOString();
    apiGet.mockResolvedValueOnce({
      prompts: {
        // Created a minute ago but never updated: the server sorts by
        // updated_at with the undated last, and the band follows that.
        '1': {
          ...item(1),
          created_at: new Date(now.getTime() - 60_000).toISOString(),
          updated_at: null,
        },
        '2': { ...item(2), updated_at: daysAgo(1) },
        '3': { ...item(3), updated_at: daysAgo(2) },
      },
      order: ['2', '3', '1'],
      has_next: false,
      total_count: 3,
    });
    await loadPrompts();
    expect(
      Array.from(
        document.querySelectorAll('#prompts-list .row-title'),
        (title) => title.textContent
      )
    ).toEqual(['Prompt 2', 'Prompt 3', 'Prompt 1']);
    expect(
      Array.from(
        document.querySelectorAll('#prompts-list .prompt-group-label h2'),
        (heading) => heading.textContent
      )
    ).toEqual(['library.group.yesterday', 'library.group.week', 'library.group.undated']);
  });

  it('shows rows in the order the server sent, ties included', async () => {
    const updated_at = new Date().toISOString();
    apiGet.mockResolvedValueOnce({
      prompts: {
        '1': { ...item(1), updated_at },
        '3': { ...item(3), updated_at },
        '2': { ...item(2), updated_at },
      },
      // The server broke the tie (id, newest first) and a page boundary only
      // continues that order; the client must not re-sort it.
      order: ['3', '2', '1'],
      has_next: false,
      total_count: 3,
    });
    await loadPrompts();
    expect(
      Array.from(
        document.querySelectorAll('#prompts-list .row-title'),
        (title) => title.textContent
      )
    ).toEqual(['Prompt 3', 'Prompt 2', 'Prompt 1']);
    expect(document.querySelectorAll('#prompts-list .prompt-group-label')).toHaveLength(1);
  });

  it('labels each date band where the day changes in server order', async () => {
    const now = new Date();
    const daysAgo = (days: number): string =>
      new Date(now.getTime() - days * 86_400_000).toISOString();
    apiGet.mockResolvedValueOnce({
      prompts: {
        '4': { ...item(4), updated_at: daysAgo(0) },
        '3': { ...item(3), updated_at: daysAgo(90) },
        '2': { ...item(2), updated_at: daysAgo(2) },
        '1': { ...item(1), updated_at: daysAgo(1) },
      },
      // Updated at is newest first, so the client keeps this sequence; the
      // dates are far apart enough to belong to four bands.
      order: ['4', '1', '2', '3'],
      has_next: false,
      total_count: 4,
    });
    await loadPrompts();
    const labels = Array.from(
      document.querySelectorAll('#prompts-list .prompt-group-label h2'),
      (heading) => heading.textContent
    );
    // Every band appears once, and every row survives the banding.
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toHaveLength(4);
    expect(document.querySelectorAll('#prompts-list .prompt-item')).toHaveLength(4);
  });

  it('opens a second band when the day changes back inside one page', async () => {
    const now = new Date();
    const daysAgo = (days: number): string =>
      new Date(now.getTime() - days * 86_400_000).toISOString();
    apiGet.mockResolvedValueOnce({
      prompts: {
        '4': { ...item(4), updated_at: daysAgo(0) },
        '3': { ...item(3), updated_at: daysAgo(90) },
        '2': { ...item(2), updated_at: daysAgo(2) },
        '1': { ...item(1), updated_at: daysAgo(1) },
      },
      // Rows that are not sorted by date (a stale page, a server change): the
      // rows keep their places and a band opens wherever the day changes.
      order: ['4', '3', '2', '1'],
      has_next: false,
      total_count: 4,
    });
    await loadPrompts();
    const labels = Array.from(
      document.querySelectorAll('#prompts-list .prompt-group-label h2'),
      (heading) => heading.textContent
    );
    expect(labels[0]).toBe('library.group.today');
    expect(
      Array.from(
        document.querySelectorAll('#prompts-list .row-title'),
        (title) => title.textContent
      )
    ).toEqual(['Prompt 4', 'Prompt 3', 'Prompt 2', 'Prompt 1']);
    expect(document.querySelectorAll('#prompts-list .prompt-item')).toHaveLength(4);
  });

  it('keeps search results in relevance order without date groups', async () => {
    Object.assign(searchState, { searchTerm: 'needle' });
    const now = Date.now();
    apiGet.mockResolvedValueOnce({
      prompts: {
        // Relevance order is oldest first; it must not be date-sorted.
        '3': { ...item(3), updated_at: new Date(now - 90 * 86_400_000).toISOString() },
        '1': { ...item(1), updated_at: new Date(now).toISOString() },
        '2': { ...item(2), updated_at: new Date(now - 3 * 86_400_000).toISOString() },
      },
      order: ['3', '1', '2'],
      has_next: false,
      total_count: 3,
    });
    await loadPrompts();
    expect(apiGet).toHaveBeenCalledWith(expect.stringContaining('/api/prompts/search?'));
    expect(document.querySelectorAll('#prompts-list .prompt-group-label')).toHaveLength(0);
    expect(
      Array.from(
        document.querySelectorAll('#prompts-list .row-title'),
        (title) => title.textContent
      )
    ).toEqual(['Prompt 3', 'Prompt 1', 'Prompt 2']);

    document.dispatchEvent(new CustomEvent('language-changed'));
    expect(document.querySelectorAll('#prompts-list .prompt-group-label')).toHaveLength(0);
    expect(
      Array.from(
        document.querySelectorAll('#prompts-list .row-title'),
        (title) => title.textContent
      )
    ).toEqual(['Prompt 3', 'Prompt 1', 'Prompt 2']);
  });

  it('never keeps an order id the merge dropped from the cache', async () => {
    await load([1, 2]);
    // Search mode keeps the relevance order; the second page names an id it
    // never delivers, which must not survive in the order.
    Object.assign(searchState, { searchTerm: 'needle' });
    apiGet.mockResolvedValueOnce({
      prompts: { '2': item(2) },
      order: ['2'],
      has_next: true,
      total_count: 3,
    });
    await loadPrompts();
    apiGet.mockResolvedValueOnce({
      prompts: { '3': item(3) },
      order: ['99', '3'],
      has_next: false,
      total_count: 3,
    });
    await loadMorePrompts();
    expect(listRowIds().sort()).toEqual(['2', '3']);
  });

  it('keeps the list a plain list: a heading band followed by its rows', async () => {
    const now = new Date();
    apiGet.mockResolvedValueOnce({
      prompts: {
        '1': { ...item(1), updated_at: new Date(now.getTime()).toISOString() },
        '2': { ...item(2), updated_at: new Date(now.getTime() - 90 * 86_400_000).toISOString() },
        '3': { ...item(3), updated_at: 'nonsense' },
      },
      has_next: false,
      total_count: 3,
    });
    await loadPrompts();
    const list = document.getElementById('prompts-list')!;
    // Every direct child of the list is a list item; a band holds only its heading.
    for (const child of Array.from(list.children)) {
      expect(child.tagName).toBe('LI');
      if (child.classList.contains('prompt-group-label')) {
        expect(child.querySelectorAll('.prompt-item')).toHaveLength(0);
        expect(child.querySelector('h2')?.textContent?.startsWith('library.group.')).toBe(true);
        // A heading is not a group of rows: it must not carry a group role.
        expect(child.getAttribute('role')).toBeNull();
      }
    }
    // An unreadable date has its own band, after Older, never filed as Older.
    expect(
      Array.from(
        list.querySelectorAll<HTMLElement>('.prompt-group-label'),
        (band) => band.textContent
      )
    ).toEqual(['library.group.today', 'library.group.older', 'library.group.undated']);
    // Each heading precedes the rows of its band.
    expect(
      Array.from(list.children).map((child) =>
        child.classList.contains('prompt-group-label')
          ? (child.textContent ?? '')
          : (child as HTMLElement).dataset.id
      )
    ).toEqual([
      'library.group.today',
      '1',
      'library.group.older',
      '2',
      'library.group.undated',
      '3',
    ]);
  });

  it('redraws the rows when the language changes', async () => {
    await load([1]);
    const row = document.querySelector('#prompts-list .prompt-item');
    document.dispatchEvent(new CustomEvent('language-changed'));
    expect(document.querySelector('#prompts-list .prompt-item')).not.toBe(row);
  });
});
