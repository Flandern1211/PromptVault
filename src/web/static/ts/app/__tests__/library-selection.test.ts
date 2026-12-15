/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelectionChange } from '@/types/library-selection';
import {
  activateByEnter,
  buildAddress,
  clearSelection,
  getSelection,
  goBack,
  handlePopState,
  initSelection,
  isValidRef,
  parseAddress,
  readInitialSelection,
  selectByKeyboard,
  selectByPointer,
  selectSkillByKeyboard,
  subscribeSelection,
  syncSelectionFromLocation,
} from '../library-selection';

let changes: SelectionChange[] = [];
let unsubscribe: () => void = () => {};
const push = vi.spyOn(window.history, 'pushState');
const replace = vi.spyOn(window.history, 'replaceState');

function start(path = '/', view: Parameters<typeof initSelection>[0] = 'library'): void {
  window.history.replaceState(null, '', path);
  initSelection(view);
  push.mockClear();
  replace.mockClear();
  changes = [];
}

beforeEach(() => {
  document.body.innerHTML = `
    <div id="keyboard-navigation-announcer"></div>
    <main id="main-content" data-selected-ref=""></main>
    <ul id="prompts-list">
      <li class="prompt-item" data-id="1" data-nav-label="First"></li>
      <li class="prompt-item" data-id="2" data-nav-label="Second"></li>
    </ul>`;
  unsubscribe = subscribeSelection((change) => changes.push(change));
  start();
});

afterEach(() => unsubscribe());

describe('addresses', () => {
  it.each([
    ['/prompts/42', { view: 'library', ref: '42' }],
    ['/favorites/prompts/7', { view: 'favorites', ref: '7' }],
    ['/shared/prompts/abc', { view: 'shared', ref: 'abc' }],
    ['/prompts/', { view: 'library', ref: '' }],
    ['/', null],
    ['/favorites', null],
    ['/skills/prompts/1', null],
    ['/prompts/1/extra', null],
  ])('parses %s', (path, expected) => {
    expect(parseAddress(path)).toEqual(expected);
  });

  it('builds view and prompt addresses', () => {
    expect(buildAddress('library', null)).toBe('/');
    expect(buildAddress('library', '3')).toBe('/prompts/3');
    expect(buildAddress('favorites', null)).toBe('/favorites');
    expect(buildAddress('favorites', '3')).toBe('/favorites/prompts/3');
    expect(buildAddress('shared', '3')).toBe('/shared/prompts/3');
    expect(buildAddress('skills', '3')).toBe('/skills');
  });

  it('only accepts positive ids of up to 18 digits', () => {
    expect(['1', '123456789012345678'].every(isValidRef)).toBe(true);
    expect(['0', '01', '-1', 'abc', '', '1234567890123456789'].some(isValidRef)).toBe(false);
  });
});

describe('history rules', () => {
  it('pushes an entry for a click', () => {
    selectByPointer('1');
    expect(push).toHaveBeenCalledWith(
      { pv: 'selection', ref: '1', fromList: true },
      '',
      '/prompts/1'
    );
    selectByPointer('2');
    expect(push).toHaveBeenLastCalledWith(
      { pv: 'selection', ref: '2', fromList: false },
      '',
      '/prompts/2'
    );
    expect(getSelection()).toEqual({ view: 'library', ref: '2', kind: 'prompt' });
  });

  it('replaces the entry for keyboard movement', () => {
    selectByKeyboard('1');
    selectByKeyboard('2');
    expect(push).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/prompts/2');
    expect(changes.map((c) => c.trigger)).toEqual(['keyboard', 'keyboard']);
  });

  it('adds no duplicate entry for Enter after Up or Down', () => {
    selectByKeyboard('1');
    activateByEnter('1');
    expect(push).not.toHaveBeenCalled();
    expect(changes.at(-1)?.trigger).toBe('enter');
    activateByEnter('2');
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('gives a skill the view address and a summary selection', () => {
    start('/favorites', 'favorites');
    selectSkillByKeyboard('9');
    expect(window.location.pathname).toBe('/favorites');
    expect(getSelection()).toEqual({ view: 'favorites', ref: '9', kind: 'skill-summary' });
    expect(push).not.toHaveBeenCalled();
  });

  it('replaces with the view address when the selection is cleared', () => {
    selectByPointer('1');
    clearSelection();
    expect(window.location.pathname).toBe('/');
    expect(replace).toHaveBeenCalled();
    expect(getSelection().ref).toBeNull();
  });

  it('pops to the list from Back when the list is the entry below', () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    selectByPointer('1');
    goBack();
    expect(back).toHaveBeenCalledTimes(1);
    // The browser then moves and fires popstate.
    window.history.replaceState(null, '', '/');
    syncSelectionFromLocation();
    expect(changes.at(-1)?.trigger).toBe('back');
    back.mockRestore();
  });

  it('replaces from Back when the page was opened on a prompt', () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    start('/prompts/5');
    readInitialSelection();
    goBack();
    expect(back).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/');
    expect(changes.at(-1)?.trigger).toBe('back');
    back.mockRestore();
  });
});

describe('reading the address', () => {
  it('selects the echoed reference on start', () => {
    start('/prompts/5');
    document.getElementById('main-content')!.dataset.selectedRef = '5';
    readInitialSelection();
    expect(getSelection()).toEqual({ view: 'library', ref: '5', kind: 'prompt' });
  });

  it('falls back to the address when the cached page echoes nothing', () => {
    start('/prompts/8');
    readInitialSelection();
    expect(getSelection().ref).toBe('8');
  });

  it('selects nothing on a view address', () => {
    readInitialSelection();
    expect(getSelection().ref).toBeNull();
    expect(changes.at(-1)?.trigger).toBe('initial');
  });

  it('applies the address after popstate and ignores same-address entries', () => {
    selectByPointer('1');
    changes = [];
    // Closing the editor or version history lands on the same address.
    syncSelectionFromLocation();
    expect(changes).toEqual([]);

    window.history.replaceState(null, '', '/prompts/2');
    syncSelectionFromLocation();
    expect(getSelection().ref).toBe('2');
    window.history.replaceState(null, '', '/');
    syncSelectionFromLocation();
    expect(getSelection()).toEqual({ view: 'library', ref: null, kind: null });
  });
});

describe('announcements', () => {
  it('announces the title of the selected row', async () => {
    selectByPointer('2');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.getElementById('keyboard-navigation-announcer')?.textContent).toBe('Second');
  });
});

describe('popstate order', () => {
  const overlays = {
    closeVersionHistory: vi.fn(),
    handleEditorPopState: vi.fn(),
    openAddressedEditor: vi.fn(() => false),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div id="version-history-modal" class="hidden"></div><div id="prompt-editor" class="hidden"></div>'
    );
    selectByPointer('1');
    window.history.replaceState(null, '', '/prompts/2');
  });

  const show = (id: string): void => document.getElementById(id)!.classList.remove('hidden');

  it('closes version history first', () => {
    show('version-history-modal');
    show('prompt-editor');
    handlePopState(overlays);
    expect(overlays.closeVersionHistory).toHaveBeenCalled();
    expect(overlays.handleEditorPopState).not.toHaveBeenCalled();
    expect(getSelection().ref).toBe('1');
  });

  it('then the editor', () => {
    show('prompt-editor');
    handlePopState(overlays);
    expect(overlays.handleEditorPopState).toHaveBeenCalled();
    expect(getSelection().ref).toBe('1');
  });

  it('and otherwise applies the address', () => {
    handlePopState(overlays);
    expect(getSelection().ref).toBe('2');
  });
});

describe('a browser that rate-limits history writes', () => {
  it('still follows the keyboard, and writes the address afterwards', () => {
    vi.useFakeTimers();
    replace.mockImplementationOnce(() => {
      throw new DOMException('Too many calls', 'SecurityError');
    });

    selectByKeyboard('2');
    expect(getSelection().ref).toBe('2');
    expect(window.location.pathname).toBe('/');

    vi.runAllTimers();
    expect(window.location.pathname).toBe('/prompts/2');
    vi.useRealTimers();
  });
});
