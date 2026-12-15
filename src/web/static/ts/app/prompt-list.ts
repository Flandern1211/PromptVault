/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { ItemResponse, PromptListResponse, PromptSummary } from '@/types';
import { setTranslatedText, t } from '@/utils/i18n';
import { apiGet } from '@/utils/api';
import { syncPaneSummary } from './reading-pane';
import { showNotification } from '@/utils/notifications';
import {
  createInitialPaginationState,
  mergePrompts,
  canLoadMore,
  type PaginationState,
  type PageSize,
} from '@/utils/pagination';
import { applyPromptColorStyles } from './colors';
import { hideElement, reportAppIssue, showElement, toggleElement } from './shared';
import { initializePromptsListKeyboardNavigation } from './keyboard-nav';
import {
  buildSearchUrl,
  currentFilters,
  hasActiveFilters,
  hasUserFilters,
  type AppliedFilters,
} from './prompt-filters';
import {
  confirmPromptEditorDiscard,
  endPromptEditorSession,
  hasUnsavedPromptChanges,
} from './prompt-editor-guard';
import { closeEditorPanel } from './editor-panel';
import { createListRow, findRowLink, icon, markOpenRow } from './list-row';
import { dateGroup, dateGroupLabel, type DateGroup } from './dates';
import { currentLibraryView, viewBaseFilter } from './library-view';
import { getSelection, isValidRef, subscribeSelection } from './library-selection';
import { selectedPromptIds, updateBulkActionsUI } from './bulk-actions';
import { syncFiltersToolbar } from './filters-toolbar';

export let promptCache: Record<string, ItemResponse> = {};
// Server order, kept separately because JavaScript enumerates integer-like
// object keys numerically even when the JSON source put them in another order.
let promptOrder: string[] = [];
export let lastSelectedPromptId: number | null = null; // Track the last selected prompt for keyboard shortcuts

export function setLastSelectedPromptId(id: number | null): void {
  lastSelectedPromptId = id;
}

// The open prompt is also the target of the history shortcut (Alt+Shift+H).
subscribeSelection(({ state }) => {
  if (state.kind === 'prompt' && state.ref !== null && isValidRef(state.ref)) {
    lastSelectedPromptId = Number(state.ref);
  }
  const container = document.getElementById('prompts-list');
  if (container) markOpenRow(container, state);
});

let listRenderedCallback: ((viewIsEmpty: boolean) => void) | null = null;

/** Be told after each render, with whether the view itself has no items. */
export function setListRenderedCallback(callback: (viewIsEmpty: boolean) => void): void {
  listRenderedCallback = callback;
}

// Global pagination state for the "Load More" prompt list flow
export let paginationState: PaginationState = createInitialPaginationState({
  searchTerm: '',
  category: 'all',
  tag: 'all',
  favorites: false,
  sharedWithMe: false,
  caseSensitive: false,
  partial: false,
  itemType: 'all',
});

export function updateLoadMoreControl(): void {
  const loadMoreBtn = document.getElementById('load-more-btn') as HTMLButtonElement | null;
  const loadMoreContainer = document.getElementById('load-more-container');
  if (!loadMoreBtn || !loadMoreContainer) {
    return;
  }
  // There is only ever a next page for a list that has rows: an empty or
  // loading list shows its own state, never a Load more button under it.
  toggleElement(loadMoreContainer, paginationState.hasNext && listHasRows());
  loadMoreBtn.disabled = paginationState.isLoadingMore;
  loadMoreBtn.textContent = paginationState.isLoadingMore
    ? t('messages.loading')
    : t('actions.loadMore');
}

/**
 * The query the list currently displays: the filter snapshot, page size and
 * endpoint captured when it was applied. Paging continues this query rather
 * than re-reading the live controls.
 */
interface AppliedQuery {
  filters: AppliedFilters;
  pageSize: PageSize;
  mode: 'browse' | 'search';
}

let appliedQuery: AppliedQuery | null = null;
// Identity of the request that owns the list. Applying a new query bumps it;
// any earlier response or failure is then ignored.
let requestToken = 0;

function queryUrl(query: AppliedQuery, page: number): string {
  return query.mode === 'search'
    ? buildSearchUrl(page, query.pageSize, query.filters)
    : `/api/prompts?page=${page}&limit=${query.pageSize}`;
}

/**
 * Order of one response page: its `order` array, narrowed to the items the
 * merged cache actually holds so a stale or filtered-out id cannot linger.
 */
function orderOfPage(data: PromptListResponse, cache: Record<string, ItemResponse>): string[] {
  const page = data.prompts || {};
  const ids = data.order?.length ? data.order : Object.keys(page);
  return ids.filter((id) => page[id] !== undefined && cache[id] !== undefined);
}

function setListBusy(busy: boolean): void {
  const promptsList = document.getElementById('prompts-list');
  if (!promptsList) return;
  promptsList.style.opacity = busy ? '0.6' : '';
  promptsList.style.pointerEvents = busy ? 'none' : '';
}

/** Announce the number of items in the view's polite live region (views.resultCount). */
function announceResultCount(count: number): void {
  const region = document.getElementById('library-result-count');
  if (region) setTranslatedText(region, 'views.resultCount', { count });
}

/**
 * Reload the list from page 1 for the active filters. Picks browse or search
 * itself; a newer call supersedes any request still in flight.
 */
export async function refreshPrompts(options: { forceBrowse?: boolean } = {}): Promise<boolean> {
  const filters = currentFilters();
  const narrowed = hasActiveFilters(filters) || filters.caseSensitive || filters.partial;
  const mode = !options.forceBrowse && narrowed ? 'search' : 'browse';
  const query: AppliedQuery = { filters, pageSize: paginationState.pageSize, mode };
  const token = ++requestToken;
  appliedQuery = query;
  paginationState = createInitialPaginationState(filters, query.pageSize);
  syncFiltersToolbar(filters);
  setListBusy(mode === 'search');
  updateLoadMoreControl();

  try {
    const data = await apiGet<PromptListResponse>(queryUrl(query, 1));
    if (token !== requestToken) return false;

    paginationState.hasNext = data.has_next;
    promptCache = mergePrompts({}, data.prompts || {}, 'replace');
    promptOrder = orderOfPage(data, promptCache);
    setListBusy(false);
    // Rows decide whether there is more to load; the control follows them.
    updateLoadMoreControl();
    renderPrompts(promptCache);
    announceResultCount(data.total_count ?? Object.keys(promptCache).length);
    updateLoadMoreControl();
    if (mode === 'search') {
      updateSearchResultsInfo(promptCache, data.total_count, filters);
    } else {
      hideElement(document.getElementById('search-results-info'));
    }
  } catch (error) {
    if (token !== requestToken) return false;
    setListBusy(false);
    if (mode === 'search') {
      reportAppIssue('searchPrompts', error, { filters });
      showNotification(t('search.error'), 'error');
      if (currentLibraryView() === 'library') {
        // Fallback to showing all prompts
        void refreshPrompts({ forceBrowse: true });
      } else {
        // The browse endpoint ignores the view's base filter (favorites, shared,
        // skills), so falling back would list unrelated prompts under the heading.
        showLoadError();
      }
    } else {
      reportAppIssue('loadPrompts', error);
      showLoadError();
    }
  }
  return true;
}

/** Reload the list for the active filters (kept for existing callers). */
export async function loadPrompts(): Promise<void> {
  await refreshPrompts();
}

/** Apply the current filters from page 1 (alias of {@link refreshPrompts}). */
/** Resolves true when this call's query was still the applied one at completion. */
export function performSearch(): Promise<boolean> {
  return refreshPrompts();
}

/**
 * A failed first load must not leave the aria-hidden skeleton pulsing forever:
 * swap it for an announced error state with a retry action.
 */
function showLoadError(): void {
  document.getElementById('prompts-skeleton')?.remove();
  const errorState = document.getElementById('prompts-error-state');
  if (errorState) {
    showElement(errorState);
    document.getElementById('prompts-retry-btn')?.focus({ preventScroll: true });
  }
}

export function initLoadErrorRetry(): void {
  document.getElementById('prompts-retry-btn')?.addEventListener('click', () => {
    const errorState = document.getElementById('prompts-error-state');
    if (errorState) hideElement(errorState);
    void loadPrompts();
  });
}

export async function loadMorePrompts(): Promise<void> {
  const query = appliedQuery;
  if (!query || !canLoadMore(paginationState)) {
    return;
  }

  const token = requestToken;
  const state = paginationState;
  state.isLoadingMore = true;
  updateLoadMoreControl();

  try {
    const nextPage = state.currentPage + 1;
    const data = await apiGet<PromptListResponse>(queryUrl(query, nextPage));
    if (token !== requestToken) return;

    state.currentPage = nextPage;
    state.hasNext = data.has_next;
    promptCache = mergePrompts(promptCache, data.prompts || {}, 'append');
    // The order covers the items actually in the response; an id the merge did
    // not keep (filtered out, or removed meanwhile) must not stay in it.
    const incomingOrder = orderOfPage(data, promptCache);
    promptOrder = [...promptOrder.filter((id) => promptCache[id])];
    for (const id of incomingOrder) if (!promptOrder.includes(id)) promptOrder.push(id);
    renderPrompts(promptCache);
  } catch (error) {
    if (token !== requestToken) return;
    reportAppIssue('loadMorePrompts', error);
  } finally {
    if (token === requestToken) {
      state.isLoadingMore = false;
      updateLoadMoreControl();
    }
  }
}

export function setPaginationPageSize(size: PageSize): void {
  paginationState.pageSize = size;
}

/**
 * Close the editor after a successful save or an approved exit.
 */
let editorClosedCallback: (() => void) | null = null;

export function setEditorClosedCallback(callback: () => void): void {
  editorClosedCallback = callback;
}

export function closePromptEditor(): void {
  const promptEditor = document.getElementById('prompt-editor');
  if (!promptEditor || promptEditor.classList.contains('hidden')) {
    return;
  }
  endPromptEditorSession();
  hideElement(promptEditor);
  closeEditorPanel();
  // The editor is a side panel and never hides the list, so closing stays
  // out of the list's initial, skeleton and error states: loading renders
  // the rows, and an error keeps its own message and retry button.
  const list = document.getElementById('prompts-list');
  if (list?.classList.contains('hidden') && list.querySelector('.prompt-item')) {
    showElement(list);
  }
  setPaginationControlsVisible(true);
  if (history.state?.modal === 'editor') history.back();
  editorClosedCallback?.();
}

export function requestPromptEditorClose(afterClose?: () => void): void {
  void confirmPromptEditorDiscard(() => {
    closePromptEditor();
    afterClose?.();
  });
}

export function handlePromptEditorPopState(): void {
  const editor = document.getElementById('prompt-editor');
  if (!editor || editor.classList.contains('hidden') || history.state?.modal === 'editor') return;
  // Back already moved to the list entry. Restore the editor entry before
  // asking so that Keep editing also preserves the next Back action.
  if (hasUnsavedPromptChanges()) history.pushState({ modal: 'editor' }, '');
  requestPromptEditorClose();
}

/** Desktop sidebar and mobile Filters panel buttons that reset every filter. */
const CLEAR_ALL_FILTERS_BUTTON_IDS = [
  'clear-all-filters-btn',
  'clear-all-filters-btn-mobile',
  'clear-all-filters-btn-toolbar',
];

/**
 * The filters the user applied. The view's own base filter (Favorites, Skills)
 * is the page itself, so it is not listed.
 */
function describeActiveFilters(filters: AppliedFilters): string[] {
  const base = viewBaseFilter(currentLibraryView());
  const activeFilters: string[] = [];
  if (filters.searchTerm) {
    activeFilters.push(
      t('search.filter.search', {
        term: filters.searchTerm,
        interpolation: { escapeValue: false },
      })
    );
  }
  if (filters.category && filters.category !== 'all') {
    activeFilters.push(
      t('search.filter.category', {
        category: filters.category,
        interpolation: { escapeValue: false },
      })
    );
  }
  if (filters.tag && filters.tag !== 'all') {
    activeFilters.push(
      t('search.filter.tag', { tag: filters.tag, interpolation: { escapeValue: false } })
    );
  }
  if (filters.favorites && !base.favorites) {
    activeFilters.push(t('search.filter.favorites'));
  }
  if (filters.partial) {
    activeFilters.push(t('search.filter.partial'));
  }
  if (filters.caseSensitive) {
    activeFilters.push(t('search.filter.caseSensitive'));
  }
  if (filters.itemType !== base.itemType) {
    activeFilters.push(
      t('search.filter.type', { type: t(`filters.itemType.${filters.itemType}`) })
    );
  }
  return activeFilters;
}

function updateSearchResultsInfo(
  prompts: Record<string, ItemResponse>,
  totalCount: number,
  filters: AppliedFilters
): void {
  const resultCount = Object.keys(prompts || {}).length;
  const searchResultsInfo = document.getElementById('search-results-info');
  if (resultCount === 0) {
    // Nothing found: the empty state says so, and a stale "N results" banner
    // must not stay above it (or come back on the next search).
    hideElement(searchResultsInfo);
    // No result clears nothing but the filters themselves, which are the cause.
    for (const id of CLEAR_ALL_FILTERS_BUTTON_IDS) {
      const button = document.getElementById(id);
      if (!button) continue;
      button.textContent = t('nav.clearFilters');
      showElement(button);
    }
    return;
  }

  // Show results count info
  if (searchResultsInfo) {
    const hasAllResults = resultCount === totalCount;
    let infoText = '';

    if (hasAllResults) {
      infoText = t('search.resultsCount', { count: resultCount });
    } else {
      infoText = t('search.resultsCountWithTotal', { count: resultCount, total: totalCount });
    }

    const activeFilters = describeActiveFilters(filters);

    if (activeFilters.length > 0) {
      infoText += ` ${t('search.filteredBy', {
        filters: activeFilters.join(', '),
        interpolation: { escapeValue: false },
      })}`;
    }

    searchResultsInfo.textContent = infoText;
    // Showing is explicit: the initial class is the only thing that hides it.
    showElement(searchResultsInfo);
  }

  // Update the clear filters buttons (sidebar and mobile Filters panel) to show result count
  // The view's own base filter (Favorites, Shared with me, Skills) is not clearable.
  const clearable =
    resultCount !== totalCount ||
    hasUserFilters(filters) ||
    filters.caseSensitive ||
    filters.partial;
  for (const id of CLEAR_ALL_FILTERS_BUTTON_IDS) {
    const clearAllFiltersBtn = document.getElementById(id);
    if (!clearAllFiltersBtn) continue;
    if (clearable) {
      clearAllFiltersBtn.textContent = t('search.clearFiltersWithCount', { count: resultCount });
      showElement(clearAllFiltersBtn);
    } else {
      hideElement(clearAllFiltersBtn);
    }
  }
}

function buildRow(id: string, item: ItemResponse): HTMLLIElement {
  return createListRow({ ...item, id: Number(id) }, currentLibraryView(), false);
}

const CHEVRON_DOWN_PATH = 'm6 9 6 6 6-6';

function appendGroupLabel(band: HTMLElement, group: DateGroup): void {
  // The heading is the band's first cell; flattenDateBands lifts it out of the
  // list with the band, so the list itself is rows only once it is on screen.
  const label = document.createElement('li');
  label.className = 'prompt-group-label';
  const heading = document.createElement('h2');
  heading.className = 'text-[11px] font-medium text-muted-ink';
  heading.textContent = dateGroupLabel(group);
  label.append(icon(CHEVRON_DOWN_PATH, 'h-3 w-3'), heading);
  band.appendChild(label);
}

/**
 * The date bands group their rows for the eye; the list stays a plain list of
 * rows, because a heading is not an item. Each band wrapper gives its heading
 * and rows back to the list, in order, once the rows are in the DOM.
 */
function flattenDateBands(container: HTMLElement): void {
  const band = container.querySelector<HTMLElement>(':scope > .prompt-group');
  if (!band) return;
  band.replaceWith(...Array.from(band.children));
  flattenDateBands(container);
}

/**
 * A reload replaces every row. Return focus to the row that had it, or to the
 * one now in its place.
 */
function rememberRowFocus(container: HTMLElement): () => void {
  const rows = (): HTMLElement[] =>
    Array.from(container.querySelectorAll<HTMLElement>('.prompt-item'));
  const focused = document.activeElement?.closest<HTMLElement>('.prompt-item');
  if (!focused || !container.contains(focused)) return () => {};
  const id = focused.dataset.id;
  const index = rows().indexOf(focused);
  return () => {
    const next = rows();
    const row = next.find((item) => item.dataset.id === id) ?? next[index] ?? next.at(-1);
    row?.querySelector<HTMLElement>('.row-link')?.focus({ preventScroll: true });
  };
}

export function renderPrompts(prompts: Record<string, ItemResponse>): void {
  const container = document.getElementById('prompts-list') as HTMLElement | null;
  const searchResultsInfo = document.getElementById('search-results-info');
  const promptsEmptyState = document.getElementById('prompts-empty-state');
  const searchEmptyState = document.getElementById('search-empty-state');

  if (!container) {
    return;
  }
  const restoreFocus = rememberRowFocus(container);
  container.replaceChildren();

  // Handle case when there are no prompts at all
  if (Object.keys(prompts).length === 0) {
    // Determine if this is a search/filter result or truly no prompts
    const applied = paginationState.activeFilters;
    const query = applied.searchTerm;
    const filtered = hasUserFilters(applied) || applied.caseSensitive || applied.partial;

    if (filtered) {
      const title = document.getElementById('search-empty-title');
      if (title) {
        setTranslatedText(
          title,
          query
            ? 'emptyStates.noSearchResults.titleWithQuery'
            : 'emptyStates.noSearchResults.title',
          { query }
        );
      }
      const cause = document.getElementById('search-empty-filters');
      if (cause) cause.textContent = describeActiveFilters(applied).join(', ');
      showElement(searchEmptyState);
      hideElement(promptsEmptyState);
      hideElement(container);
    } else {
      // Show prompts empty state
      showElement(promptsEmptyState);
      hideElement(searchEmptyState);
      hideElement(container);
    }

    if (searchResultsInfo) {
      hideElement(searchResultsInfo);
    }
    listRenderedCallback?.(!filtered);
    return;
  }

  // Hide empty states and show prompts container
  hideElement(promptsEmptyState);
  hideElement(searchEmptyState);
  toggleElement(container, true);

  // Search results arrive in relevance order: grouping them by date would
  // both hide that order and repeat group headings. Only the browse view,
  // which is presented newest-first, gets the Today / Yesterday / Older bands.
  const known = new Set(Object.keys(prompts));
  const orderedIds = [...promptOrder.filter((id) => known.has(id))];
  const seen = new Set(orderedIds);
  orderedIds.push(...Object.keys(prompts).filter((id) => !seen.has(id)));
  const entries = orderedIds.map((id) => [id, prompts[id]!] as const);

  if (appliedQuery?.mode === 'browse') {
    // The server decides the order (updated_at newest first, then id), and a
    // page boundary is only correct for that order, so it is kept as is.
    // A band opens wherever the calendar day of the next row differs from the
    // one before: rows of the same day are already together.
    const now = new Date();
    let current: DateGroup | null = null;
    let band: HTMLElement | null = null;
    for (const [id, prompt] of entries) {
      // The server sorts by updated_at (undated last); the band follows it.
      const group = dateGroup(prompt.updated_at, now);
      if (!band || group !== current) {
        current = group;
        // Each band is one block: its heading, then its rows until the next.
        band = document.createElement('div');
        band.className = 'prompt-group contents';
        appendGroupLabel(band, group);
        container.appendChild(band);
      }
      band.appendChild(buildRow(id, prompt));
    }
  } else {
    for (const [id, prompt] of entries) container.appendChild(buildRow(id, prompt));
  }

  flattenDateBands(container);
  applyPromptColorStyles();
  markOpenRow(container, getSelection());
  initializePromptsListKeyboardNavigation(container);
  restoreFocus();
  listRenderedCallback?.(false);
}

/**
export function renderPrompts(prompts: Record<string, ItemResponse>): void {
  const container = document.getElementById('prompts-list') as HTMLElement | null;
  const searchResultsInfo = document.getElementById('search-results-info');
  const promptsEmptyState = document.getElementById('prompts-empty-state');
  const searchEmptyState = document.getElementById('search-empty-state');

  if (!container) {
    return;
  }
  const restoreFocus = rememberRowFocus(container);
  container.replaceChildren();

  // Handle case when there are no prompts at all
  if (Object.keys(prompts).length === 0) {
    // Determine if this is a search/filter result or truly no prompts
    const applied = paginationState.activeFilters;
    const query = applied.searchTerm;
    const filtered = hasUserFilters(applied) || applied.caseSensitive || applied.partial;

    if (filtered) {
      const title = document.getElementById('search-empty-title');
      if (title) {
        setTranslatedText(
          title,
          query
            ? 'emptyStates.noSearchResults.titleWithQuery'
            : 'emptyStates.noSearchResults.title',
          { query }
        );
      }
      const cause = document.getElementById('search-empty-filters');
      if (cause) cause.textContent = describeActiveFilters(applied).join(', ');
      showElement(searchEmptyState);
      hideElement(promptsEmptyState);
      hideElement(container);
    } else {
      // Show prompts empty state
      showElement(promptsEmptyState);
      hideElement(searchEmptyState);
      hideElement(container);
    }

    if (searchResultsInfo) {
      hideElement(searchResultsInfo);
    }
    listRenderedCallback?.(!filtered);
    return;
  }

  // Hide empty states and show prompts container
  hideElement(promptsEmptyState);
  hideElement(searchEmptyState);
  toggleElement(container, true);

  // Search results arrive in relevance order: grouping them by date would
  // both hide that order and repeat group headings. Only the browse view,
  // which is presented newest-first, gets the Today / Yesterday / Older bands.
  const known = new Set(Object.keys(prompts));
  const orderedIds = [...promptOrder.filter((id) => known.has(id))];
  const seen = new Set(orderedIds);
  orderedIds.push(...Object.keys(prompts).filter((id) => !seen.has(id)));
  const entries = orderedIds.map((id) => [id, prompts[id]!] as const);
  if (appliedQuery?.mode === 'browse') {
    entries.sort(([, left], [, right]) => compareByRecency(left, right));
  }

  if (appliedQuery?.mode === 'browse') {
    // One label per band, in the newest-first order of the entries, even if a
    // server page interleaves timestamps.
    const now = new Date();
    const bands = new Map<DateGroup, string[]>();
    for (const [id, prompt] of entries) {
      // The server sorts by updated_at (undated last); the band follows it.
      const group = dateGroup(prompt.updated_at, now);
      const band = bands.get(group) ?? [];
      band.push(id);
      bands.set(group, band);
    }
    // Newest band first; an unreadable date goes last, under its own label,
    // wherever the server happened to sort it.
    const bandOrder: DateGroup[] = ['today', 'yesterday', 'week', 'month', 'older', 'undated'];
    const sortedBands = [...bands].sort(
      (left, right) => bandOrder.indexOf(left[0]) - bandOrder.indexOf(right[0])
    );
    for (const [group, ids] of sortedBands) {
      // Each band is one block: its heading, then its rows.
      const band = document.createElement('div');
      band.className = 'prompt-group contents';
      appendGroupLabel(band, group);
      for (const id of ids) band.appendChild(buildRow(id, prompts[id]!));
      container.appendChild(band);
    }
  } else {
    for (const [id, prompt] of entries) container.appendChild(buildRow(id, prompt));
  }

  flattenDateBands(container);
  applyPromptColorStyles();
  markOpenRow(container, getSelection());
  initializePromptsListKeyboardNavigation(container);
  restoreFocus();
  listRenderedCallback?.(false);
}

/**
 * Drop an item that no longer exists for this user from the list. A full
 * redraw would take the row and its focus away, so focus moves to the next
 * row, else the previous one, else the main region.
 */
export function removeListItem(id: string): void {
  if (!promptCache[id]) return;
  const container = document.getElementById('prompts-list');
  const row = container ? findRowLink(container, id)?.closest<HTMLElement>('.prompt-item') : null;
  const hadFocus = Boolean(row && row.contains(document.activeElement));
  const neighbour = hadFocus ? nextRowAfter(row ?? null) : null;
  delete promptCache[id];
  promptOrder = promptOrder.filter((itemId) => itemId !== id);
  selectedPromptIds.delete(Number(id));
  renderPrompts(promptCache);
  updateBulkActionsUI();
  if (!hadFocus) return;
  // The neighbour kept its id, so find it again in the redrawn list.
  const link =
    (neighbour ? findRowLink(container ?? document.body, neighbour.dataset.id ?? '') : null) ??
    container?.querySelector<HTMLElement>('.row-link');
  if (link) {
    link.focus({ preventScroll: true });
    return;
  }
  const main = document.querySelector<HTMLElement>('#main-content');
  if (!main) return;
  if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
  main.focus({ preventScroll: true });
}

/** The row after `row`, else the one before it. */
function nextRowAfter(row: HTMLElement | null): HTMLElement | null {
  if (!row) return null;
  return (row.nextElementSibling ?? row.previousElementSibling) as HTMLElement | null;
}

/** Redraw one row after a change that needs no reload, such as a favourite. */
export function updateListItem(id: string, changes: { favorite: boolean }): void {
  const item = promptCache[id];
  const container = document.getElementById('prompts-list');
  if (!container) return;
  // Unfavouriting in the Favorites view takes the row out of the view, which
  // also drops it from the cache until it is a favourite again.
  if (!changes.favorite && currentLibraryView() === 'favorites') {
    if (item) item.favorite = changes.favorite;
    removeListItem(id);
    return;
  }
  if (!item) return;
  item.favorite = changes.favorite;
  syncPaneSummary(id, item);
  const row = findRowLink(container, id)?.closest('li');
  if (!row) return;
  // Only this row changes: the others keep their elements, scroll and tab
  // stop, unlike a redraw of the whole list.
  const focusedLink = row.contains(document.activeElement)
    ? (document.activeElement as HTMLElement | null)
    : null;
  row.replaceWith(buildRow(id, item));
  applyPromptColorStyles();
  markOpenRow(container, getSelection());
  (focusedLink?.isConnected ? focusedLink : findRowLink(container, id))?.focus();
}

/**
 * Put an item back after a change that took it out of the list (unfavourited
 * in the Favorites view, then favourited again while the request was in
 * flight). The row returns where its date band says, or after its neighbours.
 */
export function restoreListItem(item: PromptSummary): void {
  const id = String(item.id);
  if (promptCache[id]) return;
  promptCache = { ...promptCache, [id]: item };
  if (!promptOrder.includes(id)) promptOrder.push(id);
  renderPrompts(promptCache);
}

// Row texts ("Today", "+2 more tags") follow the language.
document.addEventListener('language-changed', () => {
  if (Object.keys(promptCache).length > 0) renderPrompts(promptCache);
});

/** True when the list is on screen with at least one row. */
function listHasRows(): boolean {
  const list = document.getElementById('prompts-list');
  return Boolean(list && !list.classList.contains('hidden') && list.querySelector('.prompt-item'));
}

export function setPaginationControlsVisible(visible: boolean): void {
  const pageSizeControl = document.getElementById('page-size-control');
  const loadMoreContainer = document.getElementById('load-more-container');
  if (visible) {
    showElement(pageSizeControl);
    toggleElement(loadMoreContainer, paginationState.hasNext && listHasRows());
  } else {
    hideElement(pageSizeControl);
    hideElement(loadMoreContainer);
  }
}
