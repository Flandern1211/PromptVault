/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PromptSummary } from '@/types';

vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => key), language: 'en' } }));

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

describe('updateListItem in the Favorites view', () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<main id="main-content" data-library-view="favorites"></main><ul id="prompts-list"></ul>';
  });

  it('drops a prompt that is no longer a favourite', async () => {
    const { applyLibraryView } = await import('../library-view');
    const list = await import('../prompt-list');
    applyLibraryView({ favorites: false, sharedWithMe: false, itemType: 'all' });
    const prompts = { '1': item(1), '2': item(2) };
    Object.assign(list.promptCache, prompts);
    list.renderPrompts(prompts);
    expect(document.querySelectorAll('#prompts-list .prompt-item')).toHaveLength(2);

    list.updateListItem('1', { favorite: false });

    expect(list.promptCache['1']).toBeUndefined();
    expect(document.querySelectorAll('#prompts-list .prompt-item')).toHaveLength(1);
  });

  it('moves focus to the next row when the focused row leaves', async () => {
    const { applyLibraryView } = await import('../library-view');
    const list = await import('../prompt-list');
    applyLibraryView({ favorites: false, sharedWithMe: false, itemType: 'all' });
    const prompts = { '1': item(1), '2': item(2) };
    Object.assign(list.promptCache, prompts);
    list.renderPrompts(prompts);
    const first = document.querySelector<HTMLElement>('.prompt-item[data-id="1"] .row-link')!;
    first.focus();

    list.updateListItem('1', { favorite: false });

    expect(document.activeElement).toBe(
      document.querySelector('.prompt-item[data-id="2"] .row-link')
    );
  });

  it('moves focus to the previous row when the last row leaves', async () => {
    const { applyLibraryView } = await import('../library-view');
    const list = await import('../prompt-list');
    applyLibraryView({ favorites: false, sharedWithMe: false, itemType: 'all' });
    const prompts = { '1': item(1), '2': item(2) };
    Object.assign(list.promptCache, prompts);
    list.renderPrompts(prompts);
    document.querySelector<HTMLElement>('.prompt-item[data-id="2"] .row-link')!.focus();

    list.updateListItem('2', { favorite: false });

    expect(document.activeElement).toBe(
      document.querySelector('.prompt-item[data-id="1"] .row-link')
    );
  });

  it('moves focus to the main region when the list empties', async () => {
    const { applyLibraryView } = await import('../library-view');
    const list = await import('../prompt-list');
    applyLibraryView({ favorites: false, sharedWithMe: false, itemType: 'all' });
    const prompts = { '1': item(1) };
    Object.assign(list.promptCache, prompts);
    list.renderPrompts(prompts);
    document.querySelector<HTMLElement>('.prompt-item[data-id="1"] .row-link')!.focus();

    list.updateListItem('1', { favorite: false });

    const main = document.getElementById('main-content')!;
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(main);
  });
});
