/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => key), language: 'en' } }));

import { closePromptEditor } from '../prompt-list';

function mount(editorHidden: boolean): void {
  document.body.innerHTML = `
    <div id="prompt-editor" class="${editorHidden ? 'hidden' : ''}"></div>
    <div id="prompts-list" class="hidden"></div>
    <div id="pull-refresh-toolbar" class="hidden"></div>
  `;
}

describe('closePromptEditor', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('hides an open editor beside the list it overlays', () => {
    mount(false);
    closePromptEditor();
    expect(document.getElementById('prompt-editor')?.classList.contains('hidden')).toBe(true);
    // Nothing was hidden by the editor, so closing does not touch the list.
    expect(document.getElementById('prompts-list')?.classList.contains('hidden')).toBe(true);
  });

  it('never reveals a list the page is still loading', () => {
    mount(false);
    document
      .getElementById('prompts-list')!
      .insertAdjacentHTML('beforeend', '<li id="prompts-skeleton"></li>');
    closePromptEditor();
    expect(document.getElementById('prompts-list')?.classList.contains('hidden')).toBe(true);
  });

  it('shows the rows a side panel left behind', () => {
    mount(false);
    document
      .getElementById('prompts-list')!
      .insertAdjacentHTML('beforeend', '<li class="prompt-item"></li>');
    closePromptEditor();
    expect(document.getElementById('prompts-list')?.classList.contains('hidden')).toBe(false);
  });

  it('leaves a page without the list setting untouched', () => {
    mount(true);
    closePromptEditor();
    expect(document.getElementById('prompts-list')?.classList.contains('hidden')).toBe(true);
  });
});
