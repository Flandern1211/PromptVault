/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initFiltersToolbar, syncFiltersToolbar } from '../filters-toolbar';
import { setupScrollIndicators } from '@/utils/dom';

let compact = true;
let onChange: () => void = () => {};

const disclosure = (name: string): string => `
  <div data-toolbar-filter="${name}">
    <button id="toolbar-${name}-btn" aria-expanded="false">
      ${name}<span class="hidden" data-toolbar-count></span>
    </button>
    <div id="toolbar-${name}-panel" class="hidden"></div>
  </div>`;

const el = (id: string): HTMLElement => document.getElementById(id)!;
const expanded = (name: string): string | null =>
  el(`toolbar-${name}-btn`).getAttribute('aria-expanded');

beforeEach(() => {
  compact = true;
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      get matches() {
        return compact;
      },
      addEventListener: (_type: string, listener: () => void) => (onChange = listener),
    }))
  );
  document.body.innerHTML = `
    <div id="sidebar"><div id="library-search-block"><input id="search-input"></div></div>
    <div id="panel">
      <div class="scrollable-fade-wrapper"><ul id="categories-list-mobile"><li>HR</li></ul></div>
      <ul id="tags-list-mobile"><li>draft</li></ul>
    </div>
    ${disclosure('category')}
    ${disclosure('tags')}`;
  initFiltersToolbar();
});

describe('moving the controls', () => {
  it('leaves search in the header at toolbar width', () => {
    expect(el('sidebar').contains(el('search-input'))).toBe(true);
    expect(document.querySelectorAll('#search-input')).toHaveLength(1);
    expect(document.querySelector('#library-search-slot-toolbar')).toBeNull();
  });

  it('hosts the filter lists at toolbar width', () => {
    expect(el('toolbar-category-panel').contains(el('categories-list-mobile'))).toBe(true);
    expect(el('toolbar-category-panel').querySelector('.scrollable-fade-wrapper')).not.toBeNull();
    expect(el('toolbar-tags-panel').contains(el('tags-list-mobile'))).toBe(true);
  });

  it('puts them back outside that width', () => {
    el('toolbar-category-btn').click();
    compact = false;
    onChange();
    expect(el('sidebar').contains(el('search-input'))).toBe(true);
    expect(el('panel').contains(el('categories-list-mobile'))).toBe(true);
    expect(el('panel').contains(el('tags-list-mobile'))).toBe(true);
    expect(expanded('category')).toBe('false');
  });
});

describe('disclosures', () => {
  it('opens one at a time', () => {
    el('toolbar-category-btn').click();
    el('toolbar-tags-btn').click();
    expect(expanded('category')).toBe('false');
    expect(expanded('tags')).toBe('true');
    el('toolbar-tags-btn').click();
    expect(expanded('tags')).toBe('false');
  });

  it('closes on Escape and returns focus to its button', () => {
    el('toolbar-tags-btn').click();
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    el('toolbar-tags-panel').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(expanded('tags')).toBe('false');
    expect(document.activeElement).toBe(el('toolbar-tags-btn'));
  });

  it('focuses its button on click, which Safari does not do itself', () => {
    initFiltersToolbar();
    const button = document.getElementById('toolbar-category-btn') as HTMLElement;
    button.click();
    expect(document.activeElement).toBe(button);
  });

  it('closes on an outside click', () => {
    el('toolbar-category-btn').click();
    document.body.click();
    expect(expanded('category')).toBe('false');
  });

  it('closes after picking a filter', () => {
    el('toolbar-category-btn').click();
    el('toolbar-category-panel').querySelector('li')!.click();
    expect(expanded('category')).toBe('false');
    expect(document.activeElement).toBe(el('toolbar-category-btn'));
  });

  it('shows which filters are applied', () => {
    syncFiltersToolbar({ category: 'all', tag: 'draft' });
    expect(el('toolbar-category-btn').dataset.active).toBe('false');
    expect(el('toolbar-tags-btn').dataset.active).toBe('true');
    expect(el('toolbar-tags-btn').textContent).toContain('· 1');
  });
});

describe('scroll-fade wrappers', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        disconnect(): void {}
      }
    );
  });

  it('moves a wrapper added after the toolbar started', () => {
    document.body.innerHTML = `
      <div id="panel">
        <ul id="categories-list-mobile"><li>HR</li></ul>
        <ul id="tags-list-mobile"><li>draft</li></ul>
      </div>
      ${disclosure('category')}
      ${disclosure('tags')}`;
    // The list page wraps the filters after the toolbar has started.
    compact = true;
    initFiltersToolbar();
    setupScrollIndicators(el('categories-list-mobile'));
    setupScrollIndicators(el('tags-list-mobile'));
    compact = false;
    onChange();
    compact = true;
    onChange();
    expect(el('toolbar-category-panel').querySelector('.scrollable-fade-wrapper')).not.toBeNull();
    expect(el('toolbar-category-panel').contains(el('categories-list-mobile'))).toBe(true);
    expect(el('toolbar-tags-panel').contains(el('tags-list-mobile'))).toBe(true);
  });

  it('moves the wrapper back outside the toolbar width', () => {
    setupScrollIndicators(el('categories-list-mobile'));
    compact = false;
    onChange();
    expect(
      el('panel').querySelector('.scrollable-fade-wrapper')?.contains(el('categories-list-mobile'))
    ).toBe(true);
    expect(el('toolbar-category-panel').contains(el('categories-list-mobile'))).toBe(false);
  });
});
