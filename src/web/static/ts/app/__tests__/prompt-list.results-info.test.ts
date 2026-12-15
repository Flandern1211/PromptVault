/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import i18next from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiGet } from '@/utils/api';
import en from '../../../locales/en.json';
import { searchState } from '../prompt-filters';
import { applyLibraryView } from '../library-view';
import { performSearch } from '../prompt-list';

vi.mock('@/utils/api', () => ({ apiGet: vi.fn() }));
function mountView(view: string): HTMLElement {
  const main = document.createElement('main');
  main.id = 'main-content';
  main.dataset.libraryView = view;
  document.body.append(main);
  applyLibraryView(searchState);
  return main;
}

const ONE_RESULT = {
  prompts: { '1': { id: 1, title: 'One', item_type: 'prompt' } },
  has_next: false,
  total_count: 1,
};

describe('search results info line', () => {
  beforeEach(async () => {
    document.body.replaceChildren();
    for (const id of ['search-results-info', 'prompts-list']) {
      const el = document.createElement('div');
      el.id = id;
      document.body.append(el);
    }
    searchState.searchTerm = '';
    searchState.category = 'all';
    searchState.tag = 'all';
    searchState.caseSensitive = false;
    searchState.partial = false;
    vi.mocked(apiGet).mockResolvedValue(ONE_RESULT);
    await i18next.init({
      lng: 'en',
      fallbackLng: 'en',
      resources: { en: { translation: en } },
    });
  });

  afterEach(() => {
    document.body.replaceChildren();
    applyLibraryView(searchState);
  });

  it('hides the banner for an empty result and shows it again for a match', async () => {
    // A search query first, so the banner describes a search.
    searchState.searchTerm = 'abc';
    await performSearch();
    expect(document.getElementById('search-results-info')!.classList.contains('hidden')).toBe(
      false
    );

    // No result: the banner goes away with the stale count.
    vi.mocked(apiGet).mockResolvedValueOnce({ prompts: {}, has_next: false, total_count: 0 });
    await performSearch();
    expect(document.getElementById('search-results-info')!.classList.contains('hidden')).toBe(true);

    // A later search that finds something brings it back.
    vi.mocked(apiGet).mockResolvedValueOnce(ONE_RESULT);
    await performSearch();
    const info = document.getElementById('search-results-info')!;
    expect(info.classList.contains('hidden')).toBe(false);
    expect(info.textContent).toContain('1');
  });

  it('does not describe the Favorites view as a filter the user applied', async () => {
    mountView('favorites');
    await performSearch();

    const info = document.getElementById('search-results-info')!;
    expect(info.textContent).toContain('1');
    expect(info.textContent).not.toMatch(/filtered by/i);
    expect(info.textContent).not.toMatch(/favorites/i);
  });

  it('lists only the user filters on top of the Favorites view', async () => {
    mountView('favorites');
    searchState.searchTerm = 'abc';
    await performSearch();

    const text = document.getElementById('search-results-info')!.textContent!;
    expect(text).toMatch(/filtered by/i);
    expect(text).toContain('abc');
    expect(text).not.toMatch(/favorites/i);
  });

  it('does not list the Skills type as a filter on the Skills view', async () => {
    mountView('skills');
    await performSearch();

    expect(document.getElementById('search-results-info')!.textContent).not.toMatch(/filtered by/i);
  });

  it('still lists the type filter on the plain library', async () => {
    mountView('library');
    searchState.itemType = 'skill';
    await performSearch();

    expect(document.getElementById('search-results-info')!.textContent).toMatch(/filtered by/i);
    searchState.itemType = 'all';
  });

  it('does not show a filtered-by line on the Shared with me view', async () => {
    mountView('shared');
    await performSearch();

    expect(document.getElementById('search-results-info')!.textContent).not.toMatch(/filtered by/i);
  });

  it('still offers Clear All Filters when the filters match nothing', async () => {
    const clear = document.createElement('button');
    clear.id = 'clear-all-filters-btn-toolbar';
    clear.textContent = 'stale count';
    document.body.append(clear);
    mountView('library');
    searchState.searchTerm = 'nothing-matches';
    vi.mocked(apiGet).mockResolvedValueOnce({ prompts: {}, has_next: false, total_count: 0 });
    await performSearch();

    expect(clear.classList.contains('hidden')).toBe(false);
    expect(clear.textContent).toBe(en.nav.clearFilters);
  });
});
