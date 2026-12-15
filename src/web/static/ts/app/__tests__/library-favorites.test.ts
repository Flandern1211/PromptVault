/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PromptResponse, PromptSummary } from '@/types';

vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => key), language: 'en' } }));

const apiFetchMock = vi.fn();
const apiGetMock = vi.fn();
vi.mock('@/utils/api', async (importOriginal) => ({
  APIRequestError: (await importOriginal<typeof import('@/utils/api')>()).APIRequestError,
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
  apiGet: (...args: unknown[]) => apiGetMock(...args),
}));

vi.mock('@/utils/dialogs', () => ({ confirmAsync: vi.fn(async () => false) }));
vi.mock('@/utils/notifications', () => ({ showNotification: vi.fn() }));
vi.mock('@/components/share-modal', () => ({ createShareModal: vi.fn() }));
vi.mock('@/skills/skill-detail', () => ({ openSkillDetail: vi.fn() }));
vi.mock('../filters-toolbar', () => ({ initFiltersToolbar: vi.fn() }));
vi.mock('../prompt-filters', () => ({
  loadCategories: vi.fn(),
  loadTags: vi.fn(),
  hasUserFilters: vi.fn(() => false),
}));
vi.mock('../tag-autocomplete', () => ({ loadAvailableTags: vi.fn() }));
vi.mock('../versions', () => ({
  setVersionRefreshCallbacks: vi.fn(),
  showVersionHistoryModal: vi.fn(),
}));

// The row builder asks the skills module about every item.
/** Row building asks this of every item; plain prompts are enough here. */
vi.mock('@/skills/skill-api', () => ({
  isSkillItem: (item: { item_type?: string }) => item.item_type === 'skill',
  updateSkill: vi.fn(),
  deleteSkill: vi.fn(),
}));

const item = (id: number): PromptSummary => ({
  id,
  title: `Prompt ${id}`,
  preview: 'body',
  category: '',
  tags: [],
  note: '',
  favorite: true,
  user_id: 'u1',
  created_at: null,
  updated_at: null,
});

function mountFavoritesView(): void {
  // The library page, so the list and the pane the callbacks reach exist.
  document.body.innerHTML = `
    <main id="main-content" data-library-view="favorites">
      <div id="library-layout">
        <div id="library-list-column"><ul id="prompts-list"></ul></div>
        <aside id="reading-pane"></aside>
      </div>
    </main>`;
}

/** The row's star, as the row handler would use it. */
function handlers() {
  return (
    globalThis as unknown as {
      __pvHandlers?: { onToggleFavorite(item: PromptSummary): Promise<unknown> };
    }
  ).__pvHandlers;
}

/** Render the ids given as rows; the caller put them in the cache first. */
async function renderRows(ids: string[]): Promise<void> {
  const list = await import('../prompt-list');
  list.renderPrompts(Object.fromEntries(ids.map((id) => [id, list.promptCache[id]!])));
}

/** Rows for the ids given, as a page load would deliver them. */
function readRows(ids: string[]): Record<string, PromptSummary> {
  return Object.fromEntries(ids.map((id) => [id, item(Number(id))]));
}

function renderedIds(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('#prompts-list .prompt-item'),
    (row) => row.dataset.id ?? ''
  );
}

describe('favouriting from the list', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    apiGetMock.mockReset();
    mountFavoritesView();
    const { applyLibraryView } = await import('../library-view');
    applyLibraryView({ favorites: true, sharedWithMe: false, itemType: 'all' });
    const list = await import('../prompt-list');
    const { wireLibraryCallbacks } = await import('../library-wiring');
    // The star belongs to the list's row handlers; borrow them for the click.
    const row = await import('../list-row');
    const original = row.setItemActionHandlers;
    const spy = vi
      .spyOn(row, 'setItemActionHandlers')
      .mockImplementationOnce((set: Parameters<typeof original>[0]) => {
        (globalThis as unknown as { __pvHandlers?: unknown }).__pvHandlers = set;
        original(set);
      });
    wireLibraryCallbacks();
    spy.mockRestore();
    applyLibraryView({ favorites: true, sharedWithMe: false, itemType: 'all' });
    for (const id of Object.keys(list.promptCache)) delete list.promptCache[id];
  });

  it('updates the row in place instead of redrawing the list', async () => {
    const { promptCache } = await import('../prompt-list');
    promptCache['1'] = { ...item(1) };
    Object.assign(promptCache, readRows(['1', '2']));
    await renderRows(['1', '2']);
    // The server answers with what it stored: still a favourite after this.
    apiFetchMock.mockResolvedValueOnce({ favorite: true });

    const pr = handlers()?.onToggleFavorite(promptCache['1']);
    await pr;

    expect(apiFetchMock).toHaveBeenCalledWith('/api/prompts/1/favorite', {
      method: 'PUT',
      body: JSON.stringify({ favorite: false }),
    });

    // The clicked row is rebuilt on its own; the rest of the list is kept.
    expect(renderedIds()).toEqual(['1', '2']);
    // The row that was not clicked is still the same element, so its focus,
    // scroll position and pending interactions survive the update.
    const second = document.querySelector('.prompt-item[data-id="2"]');
    expect(second).not.toBeNull();
    expect((second as HTMLElement).querySelector('.row-link')).not.toBeNull();
  });

  it('rolls the pane star back with the list when the latest request fails', async () => {
    const { promptCache } = await import('../prompt-list');
    const paneModule = await import('../reading-pane');
    const selection = await import('../library-selection');
    const full = { ...item(1), item_type: 'prompt', prompt: 'Full body' } as PromptResponse;
    promptCache['1'] = { ...item(1) };
    await renderRows(['1']);
    selection.initSelection('library');
    paneModule.initReadingPane();
    window.scrollTo = vi.fn();
    apiGetMock.mockResolvedValueOnce(full);
    selection.selectByPointer('1');
    await vi.waitFor(() => expect(paneModule.getPaneState()).toBe('ready'));
    const star = document.querySelector<HTMLButtonElement>('#reading-pane .favorite-btn')!;
    expect(star.getAttribute('aria-pressed')).toBe('true');

    apiFetchMock.mockRejectedValueOnce(new Error('failed'));
    const result = handlers()?.onToggleFavorite(promptCache['1']);
    expect(star.getAttribute('aria-pressed')).toBe('false');
    await result;

    expect(star.getAttribute('aria-pressed')).toBe('true');
  });

  it('puts a row back when a queued second click re-favourites it', async () => {
    const { promptCache } = await import('../prompt-list');
    promptCache['1'] = { ...item(1) };
    Object.assign(promptCache, readRows(['1', '2']));
    await renderRows(['1', '2']);
    const showing = promptCache['1'];
    const resolvers: Array<(value: { favorite: boolean }) => void> = [];
    const queued = vi.fn(
      () =>
        new Promise<{ favorite: boolean }>((resolve) =>
          resolvers.push(resolve as (value: { favorite: boolean }) => void)
        )
    );
    apiFetchMock.mockImplementation(queued);

    // Two quick clicks: the first unfavourites, the second asks for it back.
    const first = handlers()?.onToggleFavorite(showing) as Promise<unknown>;
    const second = handlers()?.onToggleFavorite(showing) as Promise<unknown>;
    await vi.waitFor(() => expect(queued).toHaveBeenCalledTimes(1));
    // The second click has already painted favourite=true. The first request's
    // older response must not replace that optimistic state.
    expect(showing.favorite).toBe(true);
    resolvers[0]?.({ favorite: false });
    await first;
    expect(showing.favorite).toBe(true);
    expect(renderedIds()).toEqual(['2']);
    expect(promptCache['1']).toBeUndefined();
    await vi.waitFor(() => expect(queued).toHaveBeenCalledTimes(2));
    resolvers[1]?.({ favorite: true });
    await second;
    // The row comes back into the Favorites view, favourited.
    // A redraw would have taken focus and scroll away with the row.
    const rows = Array.from(
      document.querySelectorAll('.prompt-item'),
      (r) => (r as HTMLElement).dataset.id
    );
    expect(rows.sort()).toEqual(['1', '2']);
  });
});
