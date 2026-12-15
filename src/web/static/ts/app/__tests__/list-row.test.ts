/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => `tr:${key}`), language: 'en' } }));

const selectByPointer = vi.fn();
vi.mock('../library-selection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../library-selection')>()),
  selectByPointer: (...args: unknown[]) => selectByPointer(...args),
}));

import {
  createListRow,
  formatRowDate,
  handleListClick,
  markOpenRow,
  parseTimestamp,
  setItemActionHandlers,
  syncRowTabindex,
  type ItemActionHandlers,
} from '../list-row';
import { selectedPromptIds } from '../bulk-actions';
import type { PromptResponse, SkillSummary } from '@/types';

const XSS = '<img src=x onerror=alert(1)>';

function prompt(overrides: Partial<PromptResponse> = {}): PromptResponse {
  return {
    id: 1,
    item_type: 'prompt',
    title: 'A prompt',
    prompt: 'The body is never shown',
    category: 'General',
    tags: ['alpha', 'beta'],
    note: '',
    favorite: false,
    user_id: 'u1',
    created_at: '2020-03-04T10:00:00',
    updated_at: null,
    ...overrides,
  };
}

function skill(overrides: Partial<SkillSummary> = {}): SkillSummary {
  return {
    id: 7,
    item_type: 'skill',
    title: 'pdf-tools',
    skill_identifier: 'pdf-tools',
    description: 'Fill PDF forms.',
    category: 'Docs',
    tags: ['pdf'],
    favorite: false,
    file_count: 3,
    total_bytes: 2048,
    format_warnings: [],
    user_id: 'u1',
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

const handlers: ItemActionHandlers = {
  onEdit: vi.fn(),
  onDelete: vi.fn(),
  onToggleFavorite: vi.fn(),
  onCopyWithVersion: vi.fn(),
};

function mount(...rows: HTMLLIElement[]): HTMLUListElement {
  const list = document.createElement('ul');
  list.id = 'prompts-list';
  list.append(...rows);
  list.addEventListener('click', handleListClick);
  document.body.replaceChildren(list);
  return list;
}

const wide = (matches: boolean): void => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches }))
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
  selectedPromptIds.clear();
  setItemActionHandlers(handlers);
  wide(true);
});

describe('row content', () => {
  it('shows title, category and tags but never the body', () => {
    const row = createListRow(prompt(), 'library', false);
    expect(row.querySelector('.row-title')?.textContent).toBe('A prompt');
    expect(row.textContent).toContain('General');
    expect(row.textContent).toContain('alpha');
    expect(row.textContent).not.toContain('The body is never shown');
    expect(row.querySelector('.read-more-btn, .copy-btn, .favorite-btn')).toBeNull();
  });

  it('shows the star only for a favourite', () => {
    expect(createListRow(prompt(), 'library', false).querySelector('.row-favorite')).toBeNull();
    const star = createListRow(prompt({ favorite: true }), 'library', false).querySelector(
      '.row-favorite'
    );
    expect(star?.getAttribute('aria-label')).toBe('tr:library.row.favorite');
  });

  it('omits the category chip when there is none', () => {
    const row = createListRow(prompt({ category: '' }), 'library', false);
    expect(row.querySelector('[data-category-pill]')).toBeNull();
  });

  it('shows three tags and counts the rest', () => {
    const row = createListRow(prompt({ tags: ['a', 'b', 'c', 'd', 'e'] }), 'library', false);
    expect(row.querySelectorAll('[data-tag-pill]')).toHaveLength(3);
    expect(row.querySelector('.row-more-tags [aria-hidden]')?.textContent).toBe('+2');
  });

  it('puts the skill marker first', () => {
    const row = createListRow(skill(), 'library', false);
    const meta = row.querySelector('.row-meta');
    expect(meta?.firstElementChild?.classList.contains('type-badge')).toBe(true);
    expect(createListRow(prompt(), 'library', false).querySelector('.type-badge')).toBeNull();
  });

  it('links to the item address of the view, for prompts and skills alike', () => {
    const link = (view: 'library' | 'favorites' | 'shared'): string | null =>
      createListRow(prompt(), view, false).querySelector('a')!.getAttribute('href');
    expect(link('library')).toBe('/prompts/1');
    expect(link('favorites')).toBe('/favorites/prompts/1');
    expect(link('shared')).toBe('/shared/prompts/1');

    const skillLink = (view: 'library' | 'favorites' | 'skills'): string | null =>
      createListRow(skill(), view, false).querySelector('a.row-link')!.getAttribute('href');
    expect(skillLink('library')).toBe('/prompts/7');
    expect(skillLink('favorites')).toBe('/favorites/prompts/7');
    expect(skillLink('skills')).toBe('/skills/7');
  });

  it('marks the open row with aria-current', () => {
    const open = createListRow(prompt(), 'library', true);
    expect(open.querySelector('.row-link')?.getAttribute('aria-current')).toBe('true');
    const closed = createListRow(prompt(), 'library', false);
    expect(closed.querySelector('.row-link')?.hasAttribute('aria-current')).toBe(false);
  });

  it('adds the search snippet only when there is a content match', () => {
    expect(
      createListRow(prompt(), 'library', false).querySelector('.prompt-match-context')
    ).toBeNull();
    const row = createListRow(
      prompt({ match_context: 'a [[MATCH]]gizmo[[/MATCH]] here' }),
      'library',
      false
    );
    const snippet = row.querySelector('.prompt-match-context');
    expect(snippet?.querySelector('mark')?.textContent).toBe('gizmo');
    expect(snippet?.textContent).toBe('a gizmo here');
  });

  it.each([
    [
      'prompt',
      () => createListRow(prompt({ title: XSS, category: XSS, tags: [XSS] }), 'library', false),
    ],
    [
      'skill',
      () => createListRow(skill({ title: XSS, category: XSS, tags: [XSS] }), 'skills', false),
    ],
    [
      'snippet',
      () => createListRow(prompt({ match_context: `[[MATCH]]${XSS}[[/MATCH]]` }), 'library', false),
    ],
  ])('renders hostile %s values as text', (_name, build) => {
    const row = build();
    expect(row.querySelector('img, [onerror]')).toBeNull();
    expect(row.textContent).toContain(XSS);
  });

  it('keeps the bulk tick of a row across renders', () => {
    selectedPromptIds.add(1);
    const row = createListRow(prompt(), 'library', false);
    expect(row.classList.contains('selected')).toBe(true);
    expect(row.querySelector<HTMLInputElement>('.prompt-checkbox')?.checked).toBe(true);
  });
});

describe('row dates', () => {
  const now = new Date(2026, 11, 8, 15, 0);

  it('says Today, then day and month, then adds the year', () => {
    expect(formatRowDate(new Date(2026, 11, 8, 1, 0), now)).toBe('tr:library.row.today');
    expect(formatRowDate(new Date(2026, 10, 27), now)).toBe('Nov 27');
    expect(formatRowDate(new Date(2025, 10, 27), now)).toBe('Nov 27, 2025');
  });

  it('reads timestamps without an offset as UTC', () => {
    expect(parseTimestamp('2026-12-02T14:05:00')?.toISOString()).toBe('2026-12-02T14:05:00.000Z');
    expect(parseTimestamp('2026-12-02T14:05:00+02:00')?.toISOString()).toBe(
      '2026-12-02T12:05:00.000Z'
    );
    expect(parseTimestamp(null)).toBeNull();
    expect(parseTimestamp('nonsense')).toBeNull();
  });
});

describe('selection marking and tab order', () => {
  it('keeps a single row in the tab order, with its checkbox', () => {
    const list = mount(
      createListRow(prompt(), 'library', false),
      createListRow(prompt({ id: 2 }), 'library', false)
    );
    syncRowTabindex(list);
    const links = list.querySelectorAll<HTMLElement>('.row-link');
    const boxes = list.querySelectorAll<HTMLInputElement>('.prompt-checkbox');
    expect([...links].map((l) => l.tabIndex)).toEqual([0, -1]);
    expect([...boxes].map((b) => b.tabIndex)).toEqual([0, -1]);

    markOpenRow(list, { view: 'library', ref: '2', kind: 'prompt' });
    expect([...links].map((l) => l.tabIndex)).toEqual([-1, 0]);
    expect(links[1]?.getAttribute('aria-current')).toBe('true');
  });

  it('highlights nothing when the selected prompt is not loaded', () => {
    const list = mount(createListRow(prompt(), 'library', true));
    markOpenRow(list, { view: 'library', ref: '99', kind: 'prompt' });
    expect(list.querySelector('[aria-current]')).toBeNull();
  });

  it('highlights an open skill row', () => {
    const list = mount(createListRow(skill(), 'skills', false));
    markOpenRow(list, { view: 'skills', ref: '7', kind: 'prompt' });
    expect(list.querySelector('[aria-current]')).not.toBeNull();
  });
});

describe('clicks', () => {
  it('selects a prompt on a plain click', () => {
    const list = mount(createListRow(prompt(), 'library', false));
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    list.querySelector('.row-title')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(selectByPointer).toHaveBeenCalledWith('1');
  });

  it('leaves a modified click to the browser', () => {
    const list = mount(createListRow(prompt(), 'library', false));
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true });
    list.querySelector('.row-link')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(selectByPointer).not.toHaveBeenCalled();
  });

  it('does not select when the bulk checkbox is ticked', () => {
    const list = mount(createListRow(prompt(), 'library', false));
    list.querySelector<HTMLInputElement>('.prompt-checkbox')!.click();
    expect(selectedPromptIds.has(1)).toBe(true);
    expect(selectByPointer).not.toHaveBeenCalled();
  });

  it('selects a skill on a plain click, like a prompt (#155)', () => {
    const list = mount(createListRow(skill(), 'skills', false));
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    list.querySelector('.row-title')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(selectByPointer).toHaveBeenCalledWith('7');
  });
});

describe('swipe shortcuts', () => {
  function swipe(row: HTMLElement, distance: number): void {
    const at = (type: string, clientX: number): void => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      Object.defineProperty(event, 'pointerType', { value: 'touch' });
      row.dispatchEvent(event);
    };
    at('pointerdown', 200);
    at('pointermove', 200 + distance);
    at('pointerup', 200 + distance);
  }

  it('trashes on a left swipe and edits on a right swipe below lg', () => {
    wide(false);
    const row = createListRow(prompt(), 'library', false);
    swipe(row, -120);
    swipe(row, 120);
    expect(handlers.onDelete).toHaveBeenCalledWith('1');
    expect(handlers.onEdit).toHaveBeenCalledWith('1');
  });

  it('does nothing from lg up', () => {
    const row = createListRow(prompt(), 'library', false);
    swipe(row, -120);
    swipe(row, 120);
    expect(handlers.onDelete).not.toHaveBeenCalled();
    expect(handlers.onEdit).not.toHaveBeenCalled();
  });

  it('respects the viewer permission', () => {
    wide(false);
    const row = createListRow(prompt({ permission: 'read' }), 'shared', false);
    swipe(row, -120);
    swipe(row, 120);
    expect(handlers.onDelete).not.toHaveBeenCalled();
    expect(handlers.onEdit).not.toHaveBeenCalled();
  });
});
