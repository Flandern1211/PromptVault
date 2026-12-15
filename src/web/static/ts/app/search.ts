/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { debounce } from '@/utils/debounce';
import { closeSearchOverlay, isSearchOverlayOpen } from '@/search-overlay';
import { hideElement, toggleElement } from './shared';
import { syncFilterListsRovingTabindex } from './keyboard-nav';
import { loadPrompts, performSearch } from './prompt-list';
import { DEFAULT_SORT, isSortOrder, searchState } from './prompt-filters';
import { applyViewBaseFilter, currentLibraryView } from './library-view';

// How long the search overlay stays open, with no typing, after results load
// before auto-closing (FR-016). Kept well above the search debounce so the
// overlay doesn't feel like it's snapping shut while results are still being
// read.
const SEARCH_OVERLAY_AUTO_CLOSE_MS = 1200;
let overlayCloseTimeout: ReturnType<typeof setTimeout> | null = null;

/** Escape clears only the search text; a second Escape (empty field) blurs the input. */
function handleSearchEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  const input = event.currentTarget as HTMLInputElement;
  if (input.value) {
    clearSearchTerm(input.id);
  } else {
    input.blur();
  }
}

const MATCHING_TOGGLES = [
  ['partial-search-toggle', 'partial'],
  ['case-sensitive-toggle', 'caseSensitive'],
] as const;

export function setupSearchEventListeners(clearAllFilters: () => void): void {
  // Search input with debouncing (desktop)
  const searchInput = document.getElementById('search-input') as HTMLInputElement | null;
  if (searchInput) {
    searchInput.addEventListener('input', handleSearchInput);
    searchInput.addEventListener('keydown', handleSearchEscape);
  }

  // Search input (mobile drawer)
  const searchInputMobile = document.getElementById(
    'search-input-mobile'
  ) as HTMLInputElement | null;
  if (searchInputMobile) {
    searchInputMobile.addEventListener('input', handleSearchInput);
    searchInputMobile.addEventListener('keydown', handleSearchEscape);
  }

  // Search input (full-screen mobile overlay, FR-016)
  const searchInputOverlay = document.getElementById(
    'search-input-overlay'
  ) as HTMLInputElement | null;
  if (searchInputOverlay) {
    searchInputOverlay.addEventListener('input', handleSearchInput);
  }

  // Inline clear (×) buttons: clear just the search term, not other filters.
  updateSearchClearButtons();
  const searchInputClearPairs: Array<[string, string]> = [
    ['search-input-clear', 'search-input'],
    ['search-input-mobile-clear', 'search-input-mobile'],
    ['search-input-overlay-clear', 'search-input-overlay'],
  ];
  for (const [clearBtnId, inputId] of searchInputClearPairs) {
    const clearBtn = document.getElementById(clearBtnId);
    clearBtn?.addEventListener('click', () => clearSearchTerm(inputId));
  }

  for (const [id, key] of MATCHING_TOGGLES) {
    const handler = checkboxFilterHandler(id, key);
    for (const controlId of [id, `${id}-mobile`]) {
      document.getElementById(controlId)?.addEventListener('change', handler);
    }
  }

  // Clear all filters button (desktop)
  const clearAllFiltersBtn = document.getElementById('clear-all-filters-btn');
  if (clearAllFiltersBtn) {
    clearAllFiltersBtn.addEventListener('click', clearAllFilters);
  }

  // Clear all filters button (mobile)
  const clearAllFiltersBtnMobile = document.getElementById('clear-all-filters-btn-mobile');
  if (clearAllFiltersBtnMobile) {
    clearAllFiltersBtnMobile.addEventListener('click', clearAllFilters);
  }
}

function applyFilterChange(action: () => void): void {
  if (!document.body.hasAttribute('data-prompt-editing')) action();
}

function checkboxFilterHandler(
  id: string,
  key: 'caseSensitive' | 'partial'
): (event: Event) => void {
  return (event) => {
    const target = event.target as HTMLInputElement | null;
    if (!target) return;
    const checked = target.checked;
    target.checked = searchState[key];
    applyFilterChange(() => {
      searchState[key] = checked;
      for (const controlId of [id, `${id}-mobile`]) {
        const control = document.querySelector<HTMLInputElement>(`#${controlId}`);
        if (control) control.checked = checked;
      }
      void performSearch();
    });
  };
}

/** Show each search input's inline × button only while it has text. */
export function updateSearchClearButtons(): void {
  const pairs: Array<[string, string]> = [
    ['search-input', 'search-input-clear'],
    ['search-input-mobile', 'search-input-mobile-clear'],
    ['search-input-overlay', 'search-input-overlay-clear'],
  ];
  for (const [inputId, clearBtnId] of pairs) {
    const input = document.getElementById(inputId) as HTMLInputElement | null;
    const clearBtn = document.getElementById(clearBtnId);
    const icon = input?.parentElement?.querySelector('.search-input-icon');
    const hasValue = !!input?.value;
    toggleElement(clearBtn, hasValue);
    if (icon instanceof SVGElement || icon instanceof HTMLElement) {
      icon.classList.toggle('hidden', hasValue);
    }
  }
}

/** Clear only the search term (all synced inputs), preserving other active filters. */
export function clearSearchTerm(sourceInputId: string): void {
  applyFilterChange(() => {
    searchState.searchTerm = '';

    const searchInput = document.getElementById('search-input') as HTMLInputElement | null;
    const searchInputMobile = document.getElementById(
      'search-input-mobile'
    ) as HTMLInputElement | null;
    const searchInputOverlay = document.getElementById(
      'search-input-overlay'
    ) as HTMLInputElement | null;
    if (searchInput) searchInput.value = '';
    if (searchInputMobile) searchInputMobile.value = '';
    if (searchInputOverlay) searchInputOverlay.value = '';

    updateSearchClearButtons();

    const sourceInput = document.getElementById(sourceInputId) as HTMLInputElement | null;
    sourceInput?.focus();

    void performSearch();
  });
}

function handleSearchInput(event: Event): void {
  const target = event.target as HTMLInputElement | null;
  if (!target) {
    return;
  }
  const searchTerm = target.value;
  if (document.body.hasAttribute('data-prompt-editing')) target.value = searchState.searchTerm;
  applyFilterChange(() => {
    target.value = searchTerm;
    searchState.searchTerm = searchTerm;

    // Sync all search inputs (desktop, mobile drawer, mobile overlay)
    const searchInput = document.getElementById('search-input') as HTMLInputElement | null;
    const searchInputMobile = document.getElementById(
      'search-input-mobile'
    ) as HTMLInputElement | null;
    const searchInputOverlay = document.getElementById(
      'search-input-overlay'
    ) as HTMLInputElement | null;
    if (searchInput && target.id !== 'search-input') searchInput.value = searchTerm;
    if (searchInputMobile && target.id !== 'search-input-mobile')
      searchInputMobile.value = searchTerm;
    if (searchInputOverlay && target.id !== 'search-input-overlay')
      searchInputOverlay.value = searchTerm;

    updateSearchClearButtons();

    // Clear previous overlay-close timeout
    if (overlayCloseTimeout) {
      clearTimeout(overlayCloseTimeout);
      overlayCloseTimeout = null;
    }

    debouncedSearch(target.id === 'search-input-overlay');
  });
}

const debouncedSearch = debounce((isOverlayInput: boolean) => {
  void performSearch().then((applied) => {
    // Auto-close the full-screen overlay after results have been visible
    // and idle for a bit, so the user can see the filtered list without an
    // extra manual dismiss (FR-016) but isn't rushed off it while reading.
    if (applied && isOverlayInput && isSearchOverlayOpen()) {
      overlayCloseTimeout = setTimeout(() => {
        closeSearchOverlay();
      }, SEARCH_OVERLAY_AUTO_CLOSE_MS);
    }
  });
}, 300);

export function handleCategoryFilter(event: Event): void {
  const target = event.target as HTMLElement | null;
  const item = target?.closest('li');
  if (!item) return;
  applyFilterChange(() => {
    // Update active state in both desktop and mobile lists
    document.querySelectorAll('#categories-list li').forEach((li) => li.classList.remove('active'));
    document
      .querySelectorAll('#categories-list-mobile li')
      .forEach((li) => li.classList.remove('active'));

    // Add active to the clicked item
    item.classList.add('active');

    // Sync the corresponding item in the other list
    const category = item.dataset.category || 'all';
    const desktopItem = document.querySelector(`#categories-list li[data-category="${category}"]`);
    const mobileItem = document.querySelector(
      `#categories-list-mobile li[data-category="${category}"]`
    );

    if (desktopItem) desktopItem.classList.add('active');
    if (mobileItem) mobileItem.classList.add('active');
    syncFilterListsRovingTabindex();

    // Update search state and trigger search
    searchState.category = category;
    void performSearch();
  });
}

export function handleTagFilter(event: Event): void {
  const target = event.target as HTMLElement | null;
  const item = target?.closest('li');
  if (!item) return;
  applyFilterChange(() => {
    // Update active state in both desktop and mobile lists
    document.querySelectorAll('#tags-list li').forEach((li) => li.classList.remove('active'));
    document
      .querySelectorAll('#tags-list-mobile li')
      .forEach((li) => li.classList.remove('active'));

    // Add active to the clicked item
    item.classList.add('active');

    // Sync the corresponding item in the other list
    const tag = item.dataset.tag || 'all';
    const desktopItem = document.querySelector(`#tags-list li[data-tag="${tag}"]`);
    const mobileItem = document.querySelector(`#tags-list-mobile li[data-tag="${tag}"]`);

    if (desktopItem) desktopItem.classList.add('active');
    if (mobileItem) mobileItem.classList.add('active');
    syncFilterListsRovingTabindex();

    // Update search state and trigger search
    searchState.tag = tag;
    void performSearch();
  });
}

/**
 * Prompts / Skills type filter (011-skill-packages). Composes with every
 * other filter: it is one more param folded into buildSearchUrl(). The Skills
 * view fixes the type, so the control is ignored there (spec 012, R3).
 */
export function handleItemTypeFilter(event: Event): void {
  const target = event.target as HTMLSelectElement | null;
  if (!target) return;
  if (currentLibraryView() === 'skills') {
    target.value = searchState.itemType;
    return;
  }
  const value = target.value;
  target.value = searchState.itemType;
  applyFilterChange(() => {
    searchState.itemType = value === 'prompt' || value === 'skill' ? value : 'all';

    // Keep every type selector (desktop header, mobile drawer) in step.
    document.querySelectorAll<HTMLSelectElement>('.item-type-filter').forEach((select) => {
      select.value = searchState.itemType;
    });

    void loadPrompts();
  });
}

/**
 * Sort order of the library. It composes with search and every filter, and is
 * kept in the address (`?sort=`) so a reload or a shared link keeps it.
 */
export function handleSortChange(event: Event): void {
  const target = event.target as HTMLSelectElement | null;
  if (!target) return;
  const value = target.value;
  target.value = searchState.sort;
  applyFilterChange(() => {
    searchState.sort = isSortOrder(value) ? value : DEFAULT_SORT;
    target.value = searchState.sort;
    const url = new URL(window.location.href);
    if (searchState.sort === DEFAULT_SORT) url.searchParams.delete('sort');
    else url.searchParams.set('sort', searchState.sort);
    window.history.replaceState(window.history.state, '', url);
    void loadPrompts();
  });
}

export function clearAllFilters(): void {
  applyFilterChange(resetFilters);
}

function resetFilters(): void {
  // Reset search state
  searchState.searchTerm = '';
  searchState.category = 'all';
  searchState.tag = 'all';
  searchState.caseSensitive = false;
  searchState.partial = false;
  // The view's base filter (Favorites, Shared with me, Skills) is not a facet
  // and survives a clear; the Type select returns to the view's own value.
  applyViewBaseFilter(searchState, currentLibraryView());

  // Reset UI elements (desktop)
  document.querySelectorAll<HTMLSelectElement>('.item-type-filter').forEach((select) => {
    select.value = searchState.itemType;
  });

  const searchInput = document.getElementById('search-input') as HTMLInputElement | null;
  if (searchInput) {
    searchInput.value = '';
  }

  const searchInputOverlay = document.getElementById(
    'search-input-overlay'
  ) as HTMLInputElement | null;
  if (searchInputOverlay) {
    searchInputOverlay.value = '';
  }

  updateSearchClearButtons();

  for (const [id] of MATCHING_TOGGLES) {
    for (const controlId of [id, `${id}-mobile`]) {
      const control = document.querySelector<HTMLInputElement>(`#${controlId}`);
      if (control) control.checked = false;
    }
  }

  // Reset UI elements (mobile)
  const searchInputMobile = document.getElementById(
    'search-input-mobile'
  ) as HTMLInputElement | null;
  if (searchInputMobile) {
    searchInputMobile.value = '';
  }

  // Reset active states in sidebar (desktop)
  document.querySelectorAll('#categories-list li').forEach((li) => li.classList.remove('active'));
  document.querySelector('[data-category="all"]')?.classList.add('active');

  document.querySelectorAll('#tags-list li').forEach((li) => li.classList.remove('active'));
  document.querySelector('[data-tag="all"]')?.classList.add('active');

  // Reset active states in sidebar (mobile)
  document
    .querySelectorAll('#categories-list-mobile li')
    .forEach((li) => li.classList.remove('active'));
  document
    .querySelectorAll('#categories-list-mobile [data-category="all"]')
    .forEach((li) => li.classList.add('active'));

  document.querySelectorAll('#tags-list-mobile li').forEach((li) => li.classList.remove('active'));
  document
    .querySelectorAll('#tags-list-mobile [data-tag="all"]')
    .forEach((li) => li.classList.add('active'));
  syncFilterListsRovingTabindex();

  // Hide clear filters button and search results info
  const clearAllFiltersBtn = document.getElementById('clear-all-filters-btn');
  if (clearAllFiltersBtn) {
    hideElement(clearAllFiltersBtn);
  }

  const clearAllFiltersBtnMobile = document.getElementById('clear-all-filters-btn-mobile');
  if (clearAllFiltersBtnMobile) {
    hideElement(clearAllFiltersBtnMobile);
  }

  const searchResultsInfo = document.getElementById('search-results-info');
  if (searchResultsInfo) {
    hideElement(searchResultsInfo);
  }

  // Load all prompts
  void loadPrompts();
}
