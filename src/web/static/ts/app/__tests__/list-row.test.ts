/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => `tr:${key}`), language: 'en' } }));

const selectByPointer = vi.fn();
vi.mock('../library-selection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../library-selection')>()),
  selectByPointer: (...args: unknown[]) => selectByPointer(...args),
}));

import {
  createListRow,
  createSkillRow,
  handleListClick,
  markOpenRow,
  setItemActionHandlers,
  syncRowTabindex,
  type ItemActionHandlers,
} from '../list-row';
import { selectedPromptIds } from '../bulk-actions';
import { formatRowDate, parseTimestamp } from '../dates';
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
  onFavoriteToggle: vi.fn(async () => null),
  onShowHistory: vi.fn(),
  onCopyWithVersion: vi.fn(),
  onCopy: vi.fn(async () => true),
  onShare: vi.fn(),
  onOpenSkill: vi.fn(),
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

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
  selectedPromptIds.clear();
  setItemActionHandlers(handlers);
  wide(true);
});

describe('row content', () => {
  it('shows title, category, tags and the summary preview', () => {
    const row = createListRow(prompt(), 'library', false);
    expect(row.querySelector('.row-title')?.textContent).toBe('A prompt');
    expect(row.textContent).toContain('General');
    expect(row.textContent).toContain('alpha');
    expect(row.querySelector('.row-preview')?.textContent).toBe('The body is never shown');
  });

  it('hides the prompt preview from assistive technology', () => {
    const row = createListRow(prompt(), 'library', false);
    expect(row.querySelector('.row-preview')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('keeps a skill description available to assistive technology', () => {
    const row = createSkillRow(skill(), false);
    expect(row.querySelector('.row-preview')?.hasAttribute('aria-hidden')).toBe(false);
  });

  it('does not render a preview when the summary has none', () => {
    const row = createListRow(prompt({ prompt: '' }), 'library', false);
    expect(row.querySelector('.row-preview')).toBeNull();
  });

  it('shows the star in the heading only for a favourite', () => {
    const starOf = (item: PromptResponse): Element | null =>
      createListRow(item, 'library', false).querySelector('.row-link .row-favorite');
    expect(starOf(prompt())).toBeNull();
    expect(starOf(prompt({ favorite: true }))?.getAttribute('aria-label')).toBe(
      'tr:library.row.favorite'
    );
  });

  it('gives every row inline favourite and copy actions without a fixed narrow width', () => {
    const row = createListRow(prompt(), 'library', false);
    const actions = row.querySelector('.row-actions');
    expect(actions?.querySelector('.favorite-btn')).not.toBeNull();
    expect(actions?.querySelector('.copy-btn')).not.toBeNull();
    expect(actions?.classList.contains('w-[54px]')).toBe(false);
    expect(actions?.querySelector('.copy-btn')?.getAttribute('data-id')).toBe('1');
    expect(row.querySelector('.prompt-id')).toBeNull();
  });

  it.each(['read', 'edit'] as const)(
    'offers no favourite to a %s-only shared user, who only owns the copy action',
    (permission) => {
      const row = createListRow(prompt({ permission }), 'shared', false);
      expect(row.querySelector('.favorite-btn')).toBeNull();
      expect(row.querySelector('.copy-btn')).not.toBeNull();
    }
  );

  it('offers the favourite to the owner', () => {
    const row = createListRow(prompt({ permission: 'owner' }), 'shared', false);
    expect(row.querySelector('.favorite-btn')).not.toBeNull();
    expect(row.querySelector('.copy-btn')).not.toBeNull();
  });

  it('copies through the shared row handler without selecting the row', async () => {
    const row = createListRow(prompt(), 'library', false);
    const list = mount(row);
    row.querySelector<HTMLButtonElement>('.copy-btn')!.click();
    await vi.waitFor(() => expect(handlers.onCopy).toHaveBeenCalledWith('1', 'prompt'));
    expect(selectByPointer).not.toHaveBeenCalled();
    expect(list.querySelector('.prompt-item')?.getAttribute('aria-current')).toBeNull();
  });

  it('waits for the clipboard before flashing success', async () => {
    let settle!: (copied: boolean) => void;
    vi.mocked(handlers.onCopy).mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        settle = resolve;
      })
    );
    const row = createListRow(prompt(), 'library', false);
    mount(row);
    const copy = row.querySelector<HTMLButtonElement>('.copy-btn')!;

    copy.click();
    expect(copy.disabled).toBe(true);
    expect(copy.classList.contains('copy-flash')).toBe(false);
    settle(true);
    await vi.waitFor(() => expect(copy.classList.contains('copy-flash')).toBe(true));
    expect(copy.disabled).toBe(false);
  });

  it('does not flash success when the clipboard fails', async () => {
    vi.mocked(handlers.onCopy).mockResolvedValueOnce(false);
    const row = createListRow(prompt(), 'library', false);
    mount(row);
    const copy = row.querySelector<HTMLButtonElement>('.copy-btn')!;

    copy.click();
    await vi.waitFor(() => expect(copy.disabled).toBe(false));
    expect(copy.classList.contains('copy-flash')).toBe(false);
  });

  it('restarts the copy flash timer on repeated clicks', async () => {
    vi.useFakeTimers();
    const row = createListRow(prompt(), 'library', false);
    mount(row);
    const copy = row.querySelector<HTMLButtonElement>('.copy-btn')!;

    copy.click();
    await Promise.resolve();
    vi.advanceTimersByTime(700);
    copy.click();
    await Promise.resolve();
    vi.advanceTimersByTime(700);
    expect(copy.classList.contains('copy-flash')).toBe(true);

    vi.advanceTimersByTime(700);
    expect(copy.classList.contains('copy-flash')).toBe(false);
  });

  it('keeps a live copy label on the row copy button', () => {
    const row = createListRow(prompt(), 'library', false);
    const copy = row.querySelector<HTMLButtonElement>('.copy-btn')!;
    const label = copy.querySelector<HTMLElement>('[data-copy-label]');
    expect(label).not.toBeNull();
    expect(label?.getAttribute('aria-live')).toBe('polite');
    expect(label?.classList.contains('sr-only')).toBe(true);
  });

  it('un-favourites a stored favourite from the row star', async () => {
    vi.mocked(handlers.onFavoriteToggle).mockResolvedValueOnce(false);
    const row = createListRow(prompt({ favorite: true }), 'library', false);
    mount(row);
    const star = row.querySelector<HTMLButtonElement>('.favorite-btn')!;
    expect(star.getAttribute('aria-pressed')).toBe('true');
    star.click();
    // The star asks for the opposite of the flag it shows and follows the
    // stored answer; the click does not also select the row.
    await vi.waitFor(() =>
      expect(handlers.onFavoriteToggle).toHaveBeenCalledWith('prompt', '1', false)
    );
    await vi.waitFor(() => expect(star.getAttribute('aria-pressed')).toBe('false'));
    expect(selectByPointer).not.toHaveBeenCalled();
  });

  it('shows its stored flag again when a favourite is refused', async () => {
    vi.mocked(handlers.onFavoriteToggle).mockResolvedValueOnce(null);
    const row = createListRow(prompt({ favorite: false }), 'library', false);
    mount(row);
    const star = row.querySelector<HTMLButtonElement>('.favorite-btn')!;
    star.click();
    await vi.waitFor(() => expect(star.getAttribute('aria-pressed')).toBe('true'));
    // The request failed: the stored flag comes back.
    await vi.waitFor(() => expect(star.getAttribute('aria-pressed')).toBe('false'));
  });

  it('shows a dash instead of a date band guess for an unreadable timestamp', () => {
    const row = createListRow(prompt({ updated_at: 'not-a-date' }), 'library', false);
    expect(row.querySelector('.row-time')?.textContent).toBe('tr:library.row.undated');
  });

  it('shows the created date when the prompt was never updated', () => {
    const row = createListRow(prompt({ created_at: '2026-12-02T14:05:00' }), 'library', false);
    const time = row.querySelector<HTMLTimeElement>('time.row-time');
    expect(time?.dateTime).toBe('2026-12-02T14:05:00.000Z');
    expect(time?.textContent).not.toBe('tr:library.row.undated');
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
    const row = createSkillRow(skill(), false);
    const meta = row.querySelector('.row-meta');
    expect(meta?.firstElementChild?.classList.contains('type-badge')).toBe(true);
    expect(createListRow(prompt(), 'library', false).querySelector('.type-badge')).toBeNull();
  });

  it('shows a desktop-only version badge on skill rows', () => {
    const row = createSkillRow(skill({ current_version_number: 3 }), false);
    const badge = row.querySelector('.version-badge');
    expect(badge?.textContent).toBe('tr:skills.versions.badge');
    expect(badge?.classList.contains('max-lg:hidden')).toBe(true);
    expect(createListRow(prompt(), 'library', false).querySelector('.version-badge')).toBeNull();
  });

  it('links to the prompt address of the view, and uses a button for skills', () => {
    const link = (view: 'library' | 'favorites' | 'shared'): string | null =>
      createListRow(prompt(), view, false).querySelector('a')!.getAttribute('href');
    expect(link('library')).toBe('/prompts/1');
    expect(link('favorites')).toBe('/favorites/prompts/1');
    expect(link('shared')).toBe('/shared/prompts/1');

    const row = createListRow(skill(), 'library', false);
    expect(row.querySelector('a')).toBeNull();
    expect(row.querySelector('button.row-link')).not.toBeNull();
  });

  it('marks the open row, and only the row, with aria-current', () => {
    const open = createListRow(prompt(), 'library', true);
    expect(open.getAttribute('aria-current')).toBe('true');
    expect(open.querySelector('.row-link')?.hasAttribute('aria-current')).toBe(false);
    expect(open.classList.contains('bg-accent-soft!')).toBe(true);
    const closed = createListRow(prompt(), 'library', false);
    expect(closed.hasAttribute('aria-current')).toBe(false);
    expect(closed.classList.contains('bg-accent-soft!')).toBe(false);
  });

  it('offers the same inline actions on a skill row', () => {
    const row = createSkillRow(skill(), false);
    expect(row.querySelector('.copy-btn')?.getAttribute('data-id')).toBe('7');
    expect(row.querySelector('.favorite-btn')?.getAttribute('data-id')).toBe('7');
    const shared = createSkillRow(skill({ permission: 'read' }), false);
    expect(shared.querySelector('.favorite-btn')).toBeNull();
    expect(shared.querySelector('.copy-btn')).not.toBeNull();
  });

  it('copies a skill through the skill path, not the prompt one', async () => {
    const row = createSkillRow(skill(), false);
    mount(row);
    const copy = row.querySelector<HTMLButtonElement>('.copy-btn')!;
    expect(copy.getAttribute('aria-label')).toBe('tr:actions.copySkill');
    copy.click();
    await vi.waitFor(() => expect(handlers.onCopy).toHaveBeenCalledWith('7', 'skill'));
  });

  it('keeps the summary type when wiring the swipe shortcuts', () => {
    // A list summary has no body; the row only needs the flag fields to gate
    // the swipe, and the edit path re-fetches the full prompt by id.
    wide(false);
    const summary = {
      ...prompt(),
      prompt: undefined,
      preview: 'The body comes later',
    } as unknown as PromptResponse;
    const row = createListRow(summary, 'library', false);
    mount(row);
    const pointer = (type: string, clientX: number): void => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      Object.defineProperty(event, 'pointerType', { value: 'touch' });
      row.dispatchEvent(event);
    };
    pointer('pointerdown', 200);
    pointer('pointermove', 320);
    pointer('pointerup', 320);
    expect(handlers.onEdit).toHaveBeenCalledWith('1');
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
    ['skill', () => createSkillRow(skill({ title: XSS, category: XSS, tags: [XSS] }), false)],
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
    expect(links[1]?.closest('li')?.getAttribute('aria-current')).toBe('true');
    expect(links[0]?.closest('li')?.hasAttribute('aria-current')).toBe(false);
    expect(links[1]?.closest('li')?.classList.contains('bg-accent-soft!')).toBe(true);
  });

  it('highlights nothing when the selected prompt is not loaded', () => {
    const list = mount(createListRow(prompt(), 'library', true));
    markOpenRow(list, { view: 'library', ref: '99', kind: 'prompt' });
    expect(list.querySelector('[aria-current]')).toBeNull();
  });

  it('moves the open mark and the single tab stop when the open row changes', () => {
    const first = createListRow(prompt({ id: 1 }), 'library', false);
    const second = createListRow(prompt({ id: 2, title: 'Second' }), 'library', false);
    const list = mount(first, second);
    markOpenRow(list, { view: 'library', ref: '1', kind: 'prompt' });

    markOpenRow(list, { view: 'library', ref: '2', kind: 'prompt' });
    const open = Array.from(list.querySelectorAll('.prompt-item[aria-current="true"]'));
    expect(open.map((row) => (row as HTMLElement).dataset.id)).toEqual(['2']);
    // Exactly one row, and its checkbox, stay in the tab order.
    expect(list.querySelectorAll('.row-link[tabindex="0"]')).toHaveLength(1);
    expect(first.querySelector('.row-link')?.getAttribute('tabindex')).toBe('-1');
    expect(second.querySelector('.row-link')?.getAttribute('tabindex')).toBe('0');
  });

  it('leaves no row open or tabbable twice once the selection is cleared', () => {
    const first = createListRow(prompt({ id: 1 }), 'library', false);
    const second = createListRow(prompt({ id: 2, title: 'Second' }), 'library', false);
    const list = mount(first, second);
    markOpenRow(list, { view: 'library', ref: '1', kind: 'prompt' });
    markOpenRow(list, { view: 'library', ref: null, kind: 'prompt' });
    expect(list.querySelectorAll('.prompt-item[aria-current="true"]')).toHaveLength(0);
    expect(list.querySelectorAll('.row-link[tabindex="0"]')).toHaveLength(1);
  });

  it('does not highlight a skill row for a prompt address', () => {
    const list = mount(createSkillRow(skill(), false));
    markOpenRow(list, { view: 'library', ref: '7', kind: 'prompt' });
    expect(list.querySelector('[aria-current]')).toBeNull();
    markOpenRow(list, { view: 'library', ref: '7', kind: 'skill-summary' });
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

  it('opens the skill view for a skill, without selecting it', () => {
    const list = mount(createSkillRow(skill(), false));
    list.querySelector<HTMLButtonElement>('.row-link')!.click();
    expect(handlers.onOpenSkill).toHaveBeenCalledWith(7);
    expect(selectByPointer).not.toHaveBeenCalled();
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
