/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: { t: vi.fn((key: string) => key), language: 'en' },
}));

import type { ItemResponse } from '@/types';
import { closePromptEditor, renderPrompts, setEditorClosedCallback } from '../prompt-list';

const item = (id: number): ItemResponse => ({
  id,
  item_type: 'prompt',
  title: `Prompt ${id}`,
  prompt: 'Body',
  category: '',
  tags: [],
  note: '',
  favorite: false,
  user_id: 'u1',
  created_at: null,
  updated_at: null,
});

const items = (...ids: number[]): Record<string, ItemResponse> =>
  Object.fromEntries(ids.map((id) => [String(id), item(id)]));

const link = (id: number): HTMLElement =>
  document.querySelector<HTMLElement>(`.prompt-item[data-id="${id}"] .row-link`)!;

beforeEach(() => {
  document.body.innerHTML = `
    <div id="library-layout"></div>
    <ul id="prompts-list"></ul>
    <section id="reading-pane"><button class="pane-menu-btn">…</button></section>
    <div id="prompt-editor"></div>`;
});

describe('focus across a list reload', () => {
  it('stays on the same row', () => {
    renderPrompts(items(1, 2, 3));
    link(2).focus();
    renderPrompts(items(1, 2, 3));
    expect(document.activeElement).toBe(link(2));
  });

  it('moves to the row that took its place when the row is gone', () => {
    renderPrompts(items(1, 2, 3));
    link(2).focus();
    renderPrompts(items(1, 3));
    expect(document.activeElement).toBe(link(3));
  });
});

describe('closing the editor', () => {
  it('refreshes the pane after the editor', () => {
    const closed = vi.fn();
    setEditorClosedCallback(closed);
    closePromptEditor();
    expect(closed).toHaveBeenCalled();
  });
});
