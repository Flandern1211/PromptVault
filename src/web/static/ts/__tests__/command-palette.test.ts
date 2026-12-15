/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/i18n', () => ({
  t: (key: string, options?: Record<string, unknown>) => {
    const strings: Record<string, string> = {
      'commandPalette.groups.recent': 'Recent',
      'commandPalette.groups.actions': 'Actions',
      'commandPalette.groups.prompts': 'Prompts',
      'commandPalette.groups.skills': 'Skills',
      'commandPalette.groups.categories': 'Categories',
      'commandPalette.groups.tags': 'Tags',
      'commandPalette.groups.search': 'Search',
      'commandPalette.empty': 'No results for “{{query}}”',
      'commandPalette.emptyHint': 'Check the spelling.',
      'commandPalette.create': 'Create a prompt titled “{{query}}”',
      'commandPalette.searchAll': 'Search all for “{{query}}”',
      'nav.newPrompt': 'New Prompt',
      'nav.importSkill': 'Import skill',
      'nav.views.library': 'Library',
      'nav.views.favorites': 'Favorites',
      'nav.views.sharedWithMe': 'Shared with me',
      'nav.views.skills': 'Skills',
      'categories.manage': 'Manage Categories',
      'tags.manage': 'Manage Tags',
      'nav.importExport': 'Import/Export',
      'nav.backupManagement': 'Backups',
      'nav.profile': 'Profile',
      'nav.toggleTheme': 'Toggle color theme',
    };
    let value = strings[key] ?? key;
    for (const [name, replacement] of Object.entries(options ?? {})) {
      if (typeof replacement === 'string') value = value.replace(`{{${name}}}`, replacement);
    }
    return value;
  },
  tUnsafe: (key: string) => key,
}));

import {
  applyLibrarySearch,
  buildPaletteGroups,
  closeCommandPalette,
  consumePendingCommandPaletteSearch,
  initCommandPalette,
  isCommandPaletteOpen,
  openCommandPalette,
} from '@/command-palette';

function mountPalette(): HTMLElement {
  document.body.innerHTML = `
    <button id="command-palette-trigger" type="button">Open</button>
    <div id="command-palette" class="hidden" role="dialog" aria-label="Command palette">
      <input id="command-palette-input" role="combobox" />
      <div id="command-palette-results" role="listbox"></div>
    </div>
    <input id="search-input" />
    <button id="new-prompt-btn" type="button">New</button>
    <ul id="prompts-list">
      <li class="prompt-item" data-item-type="prompt">
        <span class="row-title">Alpha prompt</span>
        <a class="row-link" href="/prompts/1">Alpha</a>
      </li>
      <li class="prompt-item" data-item-type="skill">
        <span class="row-title">Alpha skill</span>
        <a class="row-link" href="/prompts/2">Alpha skill</a>
      </li>
    </ul>
    <ul id="categories-list">
      <li data-category="all">All Categories</li>
      <li data-category="Writing">Writing</li>
    </ul>
    <ul id="tags-list">
      <li data-tag="all">All Tags</li>
      <li data-tag="urgent">urgent</li>
    </ul>
  `;
  initCommandPalette();
  return document.getElementById('command-palette') as HTMLElement;
}

function pressShortcut(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  return event;
}

describe('command palette', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    for (const storage of [window.localStorage, window.sessionStorage]) {
      try {
        storage?.clear();
      } catch {
        // Some jsdom setups leave web storage unavailable; tests still mount their own state.
      }
    }
  });

  afterEach(() => {
    closeCommandPalette();
    document.body.innerHTML = '';
  });

  it('opens with Ctrl/Cmd+K and `/` outside text fields', () => {
    const root = mountPalette();
    const cmdK = pressShortcut({ key: 'k', ctrlKey: true });
    expect(cmdK.defaultPrevented).toBe(true);
    expect(isCommandPaletteOpen()).toBe(true);
    expect(root.classList.contains('flex')).toBe(true);

    closeCommandPalette();
    pressShortcut({ key: '/' });
    expect(isCommandPaletteOpen()).toBe(true);
  });

  it('ignores shortcuts while typing and opens from the trigger button', () => {
    mountPalette();
    const input = document.getElementById('search-input') as HTMLInputElement;
    input.focus();
    const event = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(isCommandPaletteOpen()).toBe(false);

    (document.getElementById('command-palette-trigger') as HTMLButtonElement).click();
    expect(isCommandPaletteOpen()).toBe(true);
  });

  it('shows actions when the query is empty', () => {
    mountPalette();
    openCommandPalette();
    const results = document.getElementById('command-palette-results') as HTMLElement;
    expect(results.textContent).toContain('Actions');
    expect(results.textContent).toContain('New Prompt');
    expect(results.querySelectorAll('[role="option"]').length).toBeGreaterThan(1);
  });

  it('groups matching prompts, skills, categories, tags and actions', () => {
    mountPalette();
    openCommandPalette('alpha');
    const results = document.getElementById('command-palette-results') as HTMLElement;
    expect(results.textContent).toContain('Prompts');
    expect(results.textContent).toContain('Skills');
    expect(results.textContent).toContain('Alpha prompt');
    expect(results.textContent).toContain('Alpha skill');
    expect(results.textContent).toContain('Search all for “alpha”');

    const categoryGroups = buildPaletteGroups('writ');
    expect(categoryGroups.map((group) => group.key)).toEqual(['categories', 'search']);

    const tagGroups = buildPaletteGroups('urg');
    expect(tagGroups.map((group) => group.key)).toEqual(['tags', 'search']);
  });

  it('shows the empty state and offers to create a prompt', () => {
    mountPalette();
    openCommandPalette('zz-nothing');
    const results = document.getElementById('command-palette-results') as HTMLElement;
    expect(results.textContent).toContain('No results for “zz-nothing”');
    expect(results.textContent).toContain('Create a prompt titled “zz-nothing”');
  });

  it('runs the New Prompt action through the existing button', () => {
    mountPalette();
    const newPrompt = document.getElementById('new-prompt-btn') as HTMLButtonElement;
    const onClick = vi.fn();
    newPrompt.addEventListener('click', onClick);
    openCommandPalette();
    const option = Array.from(
      document.querySelectorAll<HTMLButtonElement>('#command-palette-results [role="option"]')
    ).find((button) => button.textContent?.includes('New Prompt'));
    option?.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(isCommandPaletteOpen()).toBe(false);
  });

  it('handles arrow keys, Enter and Escape on the results', () => {
    mountPalette();
    openCommandPalette();
    const input = document.getElementById('command-palette-input') as HTMLInputElement;
    expect(input.getAttribute('aria-activedescendant')).toBe('command-palette-opt-0');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(input.getAttribute('aria-activedescendant')).toBe('command-palette-opt-1');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(input.getAttribute('aria-activedescendant')).toBe('command-palette-opt-0');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(isCommandPaletteOpen()).toBe(false);
  });

  it('feeds search actions into the existing library search field', () => {
    mountPalette();
    const search = document.getElementById('search-input') as HTMLInputElement;
    const onInput = vi.fn();
    search.addEventListener('input', onInput);
    applyLibrarySearch('quarterly report');
    expect(search.value).toBe('quarterly report');
    expect(onInput).toHaveBeenCalledTimes(1);
  });

  it('queues searches when no library search field is on the page', () => {
    document.body.innerHTML =
      '<div id="command-palette" class="hidden"><input id="command-palette-input" /><div id="command-palette-results"></div></div>';
    initCommandPalette();
    const location = { href: '' };
    vi.stubGlobal('location', location);
    try {
      applyLibrarySearch('from another page', true);
    } catch {
      // jsdom may throw on navigation; the queued value is still written.
    }
    expect(window.sessionStorage.getItem('promptvault.pendingSearch')).toContain(
      'from another page'
    );
    vi.unstubAllGlobals();
  });

  it('consumes a queued search on the library page', () => {
    document.body.innerHTML = '<input id="search-input" />';
    window.sessionStorage.setItem(
      'promptvault.pendingSearch',
      JSON.stringify({ query: 'queued', create: false })
    );
    consumePendingCommandPaletteSearch();
    expect((document.getElementById('search-input') as HTMLInputElement).value).toBe('queued');
    expect(window.sessionStorage.getItem('promptvault.pendingSearch')).toBeNull();
  });
});
