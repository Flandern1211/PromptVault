/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: {
    t: vi.fn((key: string, options?: Record<string, unknown>) =>
      options && 'item' in options ? `${key}:${String(options.item)}` : key
    ),
    language: 'en',
  },
}));

import type { SelectionChange } from '@/types/library-selection';
import type { PromptResponse, SkillSummary } from '@/types';
import { getSelection, initSelection, subscribeSelection } from '../library-selection';
import { createListRow, handleListClick, setItemActionHandlers } from '../list-row';
import { initializePromptsListKeyboardNavigation } from '../keyboard-nav';

const onOpenSkill = vi.fn();
let changes: SelectionChange[] = [];
subscribeSelection((change) => changes.push(change));

const base = {
  category: '',
  tags: [],
  favorite: false,
  user_id: 'u1',
  created_at: null,
  updated_at: null,
};
const items = [
  { ...base, id: 1, title: 'Alpha', prompt: 'a', note: '' } as PromptResponse,
  { ...base, id: 2, title: 'Bravo', prompt: 'b', note: '' } as PromptResponse,
  {
    ...base,
    id: 3,
    title: 'Charlie skill',
    item_type: 'skill',
    description: '',
  } as unknown as SkillSummary,
];

let list: HTMLUListElement;
const links = (): HTMLElement[] => Array.from(list.querySelectorAll<HTMLElement>('.row-link'));
const announcer = (): string =>
  document.getElementById('keyboard-navigation-announcer')?.textContent ?? '';
const frame = (): Promise<unknown> => new Promise((resolve) => requestAnimationFrame(resolve));

function press(target: HTMLElement, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const wide = (matches: boolean): void => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches }))
  );
};

beforeEach(() => {
  onOpenSkill.mockReset();
  wide(true);
  document.body.innerHTML = '<div id="keyboard-navigation-announcer"></div>';
  list = document.createElement('ul');
  list.id = 'prompts-list';
  list.append(...items.map((item) => createListRow(item, 'library', false)));
  list.addEventListener('click', handleListClick);
  document.body.appendChild(list);
  initializePromptsListKeyboardNavigation(list);
  setItemActionHandlers({
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onToggleFavorite: vi.fn(),
    onFavoriteToggle: vi.fn(async () => null),
    onShowHistory: vi.fn(),
    onCopyWithVersion: vi.fn(),
    onCopy: vi.fn(),
    onShare: vi.fn(),
    onOpenSkill,
  });
  window.history.replaceState(null, '', '/');
  initSelection('library');
  links()[0]!.focus();
  changes = [];
});

describe('moving through rows', () => {
  it('moves focus, selection and tab order with Down and Up', async () => {
    const event = press(links()[0]!, 'ArrowDown');
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(links()[1]);
    expect(links().map((link) => link.tabIndex)).toEqual([-1, 0, -1]);
    expect(getSelection().ref).toBe('2');
    expect(changes.at(-1)?.trigger).toBe('keyboard');
    expect(window.location.pathname).toBe('/prompts/2');
    await frame();
    expect(announcer()).toBe('Bravo');

    press(links()[1]!, 'ArrowUp');
    expect(getSelection().ref).toBe('1');
  });

  it('stops at the ends', () => {
    press(links()[0]!, 'ArrowUp');
    expect(document.activeElement).toBe(links()[0]);
    expect(changes).toEqual([]);
  });

  it('jumps with Home and End', () => {
    press(links()[0]!, 'End');
    expect(document.activeElement).toBe(links()[2]);
    press(links()[2]!, 'Home');
    expect(document.activeElement).toBe(links()[0]);
  });

  it('gives a skill row a summary selection with the view address', () => {
    press(links()[1]!, 'ArrowDown');
    expect(getSelection()).toEqual({ view: 'library', ref: '3', kind: 'skill-summary' });
    expect(window.location.pathname).toBe('/');
    expect(onOpenSkill).not.toHaveBeenCalled();
  });

  it('only moves focus below lg', () => {
    wide(false);
    press(links()[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(links()[1]);
    expect(changes).toEqual([]);
  });
});

describe('Enter', () => {
  it('activates a prompt row', () => {
    const event = press(links()[1]!, 'Enter');
    expect(event.defaultPrevented).toBe(true);
    expect(changes.at(-1)?.trigger).toBe('enter');
    expect(window.location.pathname).toBe('/prompts/2');
  });

  it('is left to the button on a skill row, which opens the skill view', () => {
    const event = press(links()[2]!, 'Enter');
    expect(event.defaultPrevented).toBe(false);
    // The browser turns Enter on a button into a click.
    links()[2]!.click();
    expect(onOpenSkill).toHaveBeenCalledWith(3);
    expect(changes).toEqual([]);
  });

  it('ignores modified keys, so the browser can open a new tab', () => {
    const event = press(links()[0]!, 'Enter', { metaKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(changes).toEqual([]);
  });
});

describe('type-ahead', () => {
  it('focuses the next matching row link without selecting it', async () => {
    press(links()[0]!, 'c');
    expect(document.activeElement).toBe(links()[2]);
    expect(changes).toEqual([]);
    await frame();
    expect(announcer()).toBe('accessibility.navigateTo:Charlie skill');
  });

  it('works with composed input', () => {
    list.dispatchEvent(new CompositionEvent('compositionend', { data: 'br', bubbles: true }));
    expect(document.activeElement).toBe(links()[1]);
  });

  it('does nothing for a title that matches no row', () => {
    const event = press(links()[0]!, 'z');
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(links()[0]);
  });
});
