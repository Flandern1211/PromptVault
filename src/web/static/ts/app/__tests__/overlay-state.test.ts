/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/command-palette', () => ({ isCommandPaletteOpen: vi.fn(() => false) }));
vi.mock('@/mobile-nav', () => ({ isMobileDrawerOpen: vi.fn(() => false) }));
vi.mock('@/search-overlay', () => ({ isSearchOverlayOpen: vi.fn(() => false) }));
vi.mock('../editor-panel', () => ({ hasDialogOverEditor: vi.fn(() => false) }));
vi.mock('../filters-panel', () => ({ isFiltersPanelOpen: vi.fn(() => false) }));

import { isCommandPaletteOpen } from '@/command-palette';
import { isMobileDrawerOpen } from '@/mobile-nav';
import { isSearchOverlayOpen } from '@/search-overlay';
import { hasDialogOverEditor } from '../editor-panel';
import { isFiltersPanelOpen } from '../filters-panel';
import { hasOpenOverlay, isOverlayTarget } from '../overlay-state';

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

describe('overlay state', () => {
  it('ignores the closed mobile drawer and the always-present sidebar listboxes', () => {
    document.body.innerHTML = `
      <aside id="mobile-sidebar" role="dialog" inert></aside>
      <ul role="listbox"><li role="option">All</li></ul>`;

    expect(hasOpenOverlay()).toBe(false);
  });

  it('detects an open menu, dialog or autocomplete without layout measurements', () => {
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    document.body.appendChild(menu);
    expect(hasOpenOverlay()).toBe(true);

    menu.remove();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    expect(hasOpenOverlay()).toBe(true);

    dialog.remove();
    const autocomplete = document.createElement('div');
    autocomplete.id = 'tag-autocomplete';
    document.body.appendChild(autocomplete);
    expect(hasOpenOverlay()).toBe(true);
  });

  it('uses the owning modules for drawers, search, palette, filters and editor dialogs', () => {
    for (const owner of [
      isMobileDrawerOpen,
      isSearchOverlayOpen,
      isCommandPaletteOpen,
      isFiltersPanelOpen,
      hasDialogOverEditor,
    ]) {
      vi.mocked(owner).mockReturnValueOnce(true);
      expect(hasOpenOverlay()).toBe(true);
    }
  });

  it('recognizes events inside overlays but not inside the editor itself', () => {
    const editor = document.createElement('div');
    editor.id = 'prompt-editor';
    editor.setAttribute('role', 'dialog');
    const input = document.createElement('input');
    editor.appendChild(input);
    document.body.appendChild(editor);
    expect(isOverlayTarget(input)).toBe(false);

    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const item = document.createElement('button');
    menu.appendChild(item);
    document.body.appendChild(menu);
    expect(isOverlayTarget(item)).toBe(true);
  });
});
