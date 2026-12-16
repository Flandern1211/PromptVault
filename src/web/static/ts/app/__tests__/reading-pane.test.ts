/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: {
    t: vi.fn((key: string, options?: Record<string, unknown>) =>
      options && 'name' in options ? `${key}:${String(options.name)}` : key
    ),
    language: 'en',
  },
}));

const apiGet = vi.fn();
vi.mock('@/utils/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/api')>()),
  apiGet: (...args: unknown[]) => apiGet(...args),
}));
vi.mock('@/utils/notifications', () => ({ showNotification: vi.fn() }));
vi.mock('../shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shared')>()),
  reportAppIssue: vi.fn(),
}));

import { APIRequestError } from '@/utils/api';
import { substitutePlaceholders } from '@/utils/placeholders';
import type { PromptResponse, SkillSummary } from '@/types';
import {
  activateByEnter,
  clearSelection,
  initSelection,
  selectByKeyboard,
  selectByPointer,
  selectSkillByKeyboard,
} from '../library-selection';
import { setItemActionHandlers, type ItemActionHandlers } from '../list-row';
import { promptCache } from '../prompt-list';
import {
  copyRowPrompt,
  currentPaneItem,
  getPaneState,
  handleItemGone,
  initReadingPane,
  KEYBOARD_SETTLE_MS,
  refreshPane,
  setPaneFavorite,
  setPaneListEmpty,
  syncPaneSummary,
} from '../reading-pane';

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

function prompt(overrides: Partial<PromptResponse> = {}): PromptResponse {
  return {
    id: 1,
    item_type: 'prompt',
    title: 'Blog post outline',
    prompt: 'For [AUDIENCE] in a {TONE} voice. Again [AUDIENCE].',
    category: 'Marketing',
    tags: ['seo'],
    note: '',
    favorite: false,
    user_id: 'u1',
    created_at: '2026-12-02T14:05:00',
    updated_at: null,
    semantic_version: '1.2.0',
    ...overrides,
  };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const pane = (): HTMLElement => document.getElementById('reading-pane')!;
const find = <T extends HTMLElement = HTMLElement>(selector: string): T =>
  pane().querySelector<T>(selector)!;
const notFound = (): APIRequestError => new APIRequestError(404, { detail: 'not found' });

async function open(item: PromptResponse): Promise<void> {
  apiGet.mockResolvedValueOnce(item);
  selectByPointer(String(item.id));
  await flush();
}

function type(index: number, value: string): void {
  const input = find<HTMLInputElement>(`#pane-placeholder-${index}`);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  vi.clearAllMocks();
  apiGet.mockReset();
  for (const key of Object.keys(promptCache)) delete promptCache[key];
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  Object.assign(navigator, { clipboard: { writeText: vi.fn(() => Promise.resolve()) } });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true }))
  );
  window.scrollTo = vi.fn();
  document.body.innerHTML =
    '<div id="keyboard-navigation-announcer"></div><ul id="prompts-list"></ul><section id="reading-pane"></section>';
  window.history.replaceState(null, '', '/');
  initSelection('library');
  initReadingPane();
  setItemActionHandlers(handlers);
});

afterEach(() => vi.useRealTimers());

describe('pane states', () => {
  it('invites to pick a prompt when nothing is selected', () => {
    setPaneListEmpty(false);
    expect(getPaneState()).toBe('nothing-selected');
    expect(find('.pane-title').textContent).toBe('library.pane.nothingTitle');
  });

  it('stays empty when the view has no items', () => {
    setPaneListEmpty(true);
    expect(getPaneState()).toBe('empty-library');
    expect(pane().childElementCount).toBe(0);
  });

  it('shows loading, then the prompt', async () => {
    apiGet.mockResolvedValueOnce(prompt());
    selectByPointer('1');
    expect(getPaneState()).toBe('loading');
    await flush();
    expect(getPaneState()).toBe('ready');
    expect(apiGet.mock.calls[0]?.[0]).toBe('/api/prompts/1');
    expect(find('.pane-title').textContent).toBe('Blog post outline');
  });

  it('shows not found for a 404 and offers the way back', async () => {
    apiGet.mockRejectedValueOnce(notFound());
    selectByPointer('999');
    await flush();
    expect(getPaneState()).toBe('not-found');
    find<HTMLButtonElement>('.pane-action').click();
    expect(window.location.pathname).toBe('/');
    expect(getPaneState()).toBe('nothing-selected');
  });

  it('shows not found for a malformed reference without asking the server', () => {
    selectByPointer('abc');
    expect(getPaneState()).toBe('not-found');
    expect(apiGet).not.toHaveBeenCalled();
  });

  it('shows not found for the id of a skill', async () => {
    await open({ ...prompt(), item_type: 'skill' } as unknown as PromptResponse);
    expect(getPaneState()).toBe('not-found');
  });

  it('says the prompt is unavailable offline when nothing is cached', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    apiGet.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    selectByPointer('3');
    await flush();
    expect(getPaneState()).toBe('offline-not-found');
    expect(pane().textContent).toContain('offline.unavailableOffline');
  });

  it('reads a listed prompt from the list cache when offline', async () => {
    promptCache['3'] = prompt({ id: 3, title: 'Cached' });
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    apiGet.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    selectByPointer('3');
    await flush();
    expect(getPaneState()).toBe('ready');
    expect(find('.pane-title').textContent).toBe('Cached');
  });

  it('reads what the list has of a prompt it cannot fetch offline', async () => {
    promptCache['3'] = {
      id: 3,
      item_type: 'prompt',
      title: 'Draft email',
      preview: 'Write an email about the launch',
      category: '',
      tags: [],
      note: '',
      favorite: false,
      user_id: 'u1',
      created_at: null,
      updated_at: null,
    };
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    apiGet.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    selectByPointer('3');
    await flush();
    // The body was never downloaded, but the pane still shows the title and
    // the preview instead of claiming the prompt does not exist.
    expect(getPaneState()).toBe('offline-not-found');
    expect(pane().textContent).toContain('Draft email');
    expect(pane().textContent).toContain('Write an email about the launch');
    expect(pane().querySelector('.pane-offline-preview')).not.toBeNull();
    expect(find('.pane-action').textContent).toBe('actions.retry');

    document.dispatchEvent(new CustomEvent('language-changed'));
    expect(getPaneState()).toBe('offline-not-found');
    expect(pane().textContent).toContain('Draft email');
    expect(pane().textContent).toContain('Write an email about the launch');
  });

  it('offers a retry when the server fails', async () => {
    apiGet.mockRejectedValueOnce(new APIRequestError(500, { detail: 'boom' }));
    selectByPointer('4');
    await flush();
    expect(getPaneState()).toBe('load-error');
    apiGet.mockResolvedValueOnce(prompt({ id: 4 }));
    find<HTMLButtonElement>('.pane-action').click();
    await flush();
    expect(getPaneState()).toBe('ready');
  });

  it('summarises a skill reached with the keyboard', () => {
    const skill = {
      id: 7,
      item_type: 'skill',
      title: 'PDF report builder',
      description: 'Builds a report.',
      category: 'Ops',
      tags: ['pdf'],
      file_count: 4,
      updated_at: null,
      created_at: null,
    } as unknown as SkillSummary;
    promptCache['7'] = skill;
    selectSkillByKeyboard('7');
    expect(getPaneState()).toBe('skill-summary');
    expect(pane().textContent).toContain('Builds a report.');
    expect(pane().textContent).toContain('skills.detail.files');
    expect(handlers.onOpenSkill).not.toHaveBeenCalled();
    find<HTMLButtonElement>('.skill-open-btn').click();
    expect(handlers.onOpenSkill).toHaveBeenCalledWith(7);
    expect(apiGet).not.toHaveBeenCalled();
  });

  it('shows the skill summary in the side pane, and favourites its own metadata', async () => {
    const skill = {
      id: 7,
      item_type: 'skill',
      title: 'PDF report builder',
      description: 'Builds a report.',
      category: 'Ops',
      tags: ['pdf'],
      file_count: 4,
      favorite: false,
      updated_at: null,
      created_at: null,
    } as unknown as SkillSummary;
    promptCache['7'] = skill;
    selectSkillByKeyboard('7');
    // The wide-screen pane is shown for a selected skill, not only a prompt.
    expect(document.body.hasAttribute('data-pane-open')).toBe(true);

    find<HTMLButtonElement>('.favorite-btn').click();
    await vi.waitFor(() =>
      expect(handlers.onFavoriteToggle).toHaveBeenCalledWith('skill', '7', true)
    );
  });

  it('gives a favourite button only to the owner', () => {
    promptCache['7'] = {
      id: 7,
      item_type: 'skill',
      title: 'Shared skill',
      description: null,
      category: '',
      tags: [],
      file_count: 1,
      favorite: false,
      permission: 'read',
      updated_at: null,
      created_at: null,
    } as unknown as SkillSummary;
    selectSkillByKeyboard('7');
    expect(pane().querySelector('.favorite-btn')).toBeNull();
  });
});

describe('metadata', () => {
  it('shows category, tags, version, date and owner', async () => {
    await open(prompt({ owner_name: 'Ada' }));
    expect(find('.pane-labels').textContent).toContain('Marketing');
    expect(find('.pane-labels').textContent).toContain('seo');
    const facts = find('.pane-facts').textContent ?? '';
    expect(facts).toContain('library.pane.version');
    expect(facts).toContain('library.pane.updated');
    expect(facts).toContain('library.pane.owner:Ada');
  });

  it('leaves the owner out when there is none', async () => {
    await open(prompt({ semantic_version: null }));
    const facts = find('.pane-facts').textContent ?? '';
    expect(facts).not.toContain('library.pane.owner');
    expect(facts).toContain('version.unversioned');
  });

  it('flags shared and legacy public prompts', async () => {
    await open(prompt({ shared: true, legacy_public: true }));
    expect(pane().querySelector('.shared-badge')).not.toBeNull();
    expect(pane().querySelector('.legacy-public-badge')).toBeNull();
    await open(prompt({ id: 2, legacy_public: true }));
    expect(pane().querySelector('.legacy-public-badge')).not.toBeNull();
  });
});

describe('permissions', () => {
  const actions = (): Record<string, boolean> =>
    Object.fromEntries(
      ['favorite', 'edit', 'copy-with-version', 'history', 'share', 'delete', 'copy'].map(
        (name) => [name, pane().querySelector(`.${name}-btn`) !== null]
      )
    );
  const all = {
    favorite: true,
    edit: true,
    'copy-with-version': true,
    history: true,
    share: true,
    delete: true,
    copy: true,
  };

  it.each([
    ['owner', all],
    [undefined, all],
    ['edit', { ...all, favorite: false, share: false, delete: false }],
    ['read', { ...all, favorite: false, edit: false, share: false, delete: false }],
  ] as const)('gates the actions for %s', async (permission, expected) => {
    await open(prompt(permission ? { permission } : {}));
    expect(actions()).toEqual(expected);
  });

  it('sends every action to its handler', async () => {
    const item = prompt();
    await open(item);
    for (const name of ['favorite', 'edit', 'history', 'share', 'delete']) {
      find<HTMLButtonElement>(`.${name}-btn`).click();
    }
    // The pane's star goes through the kind-aware toggle.
    await vi.waitFor(() =>
      expect(handlers.onFavoriteToggle).toHaveBeenCalledWith('prompt', '1', true)
    );
    expect(handlers.onEdit).toHaveBeenCalledWith('1');
    expect(handlers.onShowHistory).toHaveBeenCalledWith(1, 'Blog post outline');
    expect(handlers.onShare).toHaveBeenCalledWith(item);
    expect(handlers.onDelete).toHaveBeenCalledWith('1');
  });

  it('labels delete as Move to Trash', async () => {
    await open(prompt());
    expect(find('.delete-btn').textContent).toBe('trash.move');
  });
});

describe('placeholders', () => {
  const marks = (): HTMLElement[] => Array.from(pane().querySelectorAll('mark'));

  it('has one field per distinct placeholder', async () => {
    await open(prompt());
    const labels = Array.from(
      pane().querySelectorAll('.pane-placeholders label'),
      (l) => l.textContent
    );
    expect(labels).toEqual(['AUDIENCE', 'TONE']);
    expect(marks()).toHaveLength(3);
  });

  it('has no panel for a prompt without placeholders', async () => {
    await open(prompt({ prompt: 'Plain <b>text</b>' }));
    expect(pane().querySelector('.pane-placeholders')).toBeNull();
    expect(find('.pane-content').textContent).toBe('Plain <b>text</b>');
    expect(pane().querySelector('.pane-content b')).toBeNull();
  });

  it('updates the preview as the user types and copies exactly that text', async () => {
    const item = prompt();
    await open(item);
    expect(marks().map((m) => m.dataset.filled)).toEqual(['false', 'false', 'false']);

    type(0, '<heads>');
    expect(marks().map((m) => m.textContent)).toEqual(['<heads>', '{TONE}', '<heads>']);
    expect(marks().map((m) => m.dataset.filled)).toEqual(['true', 'false', 'true']);

    find<HTMLButtonElement>('.copy-btn').click();
    const expected = substitutePlaceholders(item.prompt, new Map([['[AUDIENCE]', '<heads>']]));
    // The pane copies through the same row handler as the list (wired in the app).
    await vi.waitFor(() => expect(handlers.onCopy).toHaveBeenCalledWith('1', 'prompt'));
    expect(find('.pane-content').textContent).toBe(expected);

    type(0, '');
    expect(marks()[0]?.textContent).toBe('[AUDIENCE]');
  });

  it('copies a row through the pane placeholder values', async () => {
    const item = prompt();
    await open(item);
    type(0, 'row readers');

    expect(await copyRowPrompt('1')).toBe(true);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      substitutePlaceholders(item.prompt, new Map([['[AUDIENCE]', 'row readers']]))
    );
  });

  it('fetches the full body before copying a row that is not open', async () => {
    const item = prompt({ id: 9, prompt: 'For [AUDIENCE]' });
    apiGet.mockResolvedValueOnce(item);

    expect(await copyRowPrompt('9')).toBe(true);
    expect(apiGet).toHaveBeenCalledWith('/api/prompts/9');
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('For [AUDIENCE]');
  });

  it('copies a skill from its SKILL.md through the skills API', async () => {
    apiGet.mockResolvedValueOnce({
      id: 7,
      item_type: 'skill',
      title: 'PDF report builder',
      files: [
        { path: 'README.md', size: 10, is_text: true, sha256: 'a' },
        { path: 'SKILL.md', size: 20, is_text: true, sha256: 'b' },
      ],
    });
    apiGet.mockResolvedValueOnce({
      path: 'SKILL.md',
      size: 20,
      is_text: true,
      truncated: false,
      text: '# PDF\nBuild reports.',
    });

    expect(await copyRowPrompt('7', 'skill')).toBe(true);
    expect(apiGet.mock.calls.map((call) => call[0])).toEqual([
      '/api/skills/7',
      '/api/skills/7/files/content?path=SKILL.md',
    ]);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('# PDF\nBuild reports.');
  });

  it('passes the filled values to Copy with version', async () => {
    await open(prompt());
    type(1, 'calm');
    find<HTMLButtonElement>('.copy-with-version-btn').click();
    expect(handlers.onCopyWithVersion).toHaveBeenCalledWith('1', new Map([['{TONE}', 'calm']]));
  });

  it('tells [NAME] and {NAME} apart', async () => {
    await open(prompt({ prompt: '[NAME] and {NAME}' }));
    const labels = Array.from(pane().querySelectorAll('label'), (l) => l.textContent);
    expect(labels).toEqual(['[NAME]', '{NAME}']);
  });

  it('resets the fields when the selection changes', async () => {
    await open(prompt());
    type(0, 'kept only here');
    await open(prompt({ id: 2 }));
    await open(prompt());
    expect(find<HTMLInputElement>('#pane-placeholder-0').value).toBe('');
  });
});

describe('fast selection changes', () => {
  it('drops a late response for an earlier selection', async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    apiGet.mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)));
    selectByPointer('1');
    await open(prompt({ id: 2, title: 'Second' }));
    resolveFirst(prompt({ title: 'First, too late' }));
    await flush();
    expect(find('.pane-title').textContent).toBe('Second');
  });

  it('aborts the previous request', async () => {
    apiGet.mockImplementation(() => new Promise(() => {}));
    selectByPointer('1');
    selectByPointer('2');
    const signal = (apiGet.mock.calls[0]?.[1] as { signal: AbortSignal }).signal;
    expect(signal.aborted).toBe(true);
  });

  it('waits for the keyboard to settle before loading', () => {
    vi.useFakeTimers();
    apiGet.mockImplementation(() => new Promise(() => {}));
    for (const ref of ['1', '2', '3']) {
      selectByKeyboard(ref);
      vi.advanceTimersByTime(KEYBOARD_SETTLE_MS - 20);
    }
    expect(apiGet).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    expect(apiGet.mock.calls.map((c) => c[0])).toEqual(['/api/prompts/3']);
  });

  it('loads at once on Enter and focuses the heading', async () => {
    apiGet.mockResolvedValue(prompt());
    selectByKeyboard('1');
    activateByEnter('1');
    expect(apiGet).toHaveBeenCalledTimes(1);
    await flush();
    expect(document.activeElement).toBe(find('.pane-title'));
  });

  it('focuses the heading on Enter when the prompt is already shown', async () => {
    await open(prompt());
    activateByEnter('1');
    expect(document.activeElement).toBe(find('.pane-title'));
  });

  it('leaves focus on the row for a click', async () => {
    await open(prompt());
    expect(pane().contains(document.activeElement)).toBe(false);
  });
});

describe('after actions', () => {
  it('turns to not found when the prompt is gone and drops its row', async () => {
    promptCache['1'] = prompt();
    await open(prompt());
    handleItemGone('1');
    expect(getPaneState()).toBe('not-found');
    expect(promptCache['1']).toBeUndefined();
  });

  it('ignores another item being gone', async () => {
    await open(prompt());
    handleItemGone('5');
    expect(getPaneState()).toBe('ready');
  });

  it('shows the saved values after a refresh and keeps typed values', async () => {
    await open(prompt());
    type(0, 'me');
    apiGet.mockResolvedValueOnce(prompt({ title: 'Edited' }));
    await refreshPane();
    expect(find('.pane-title').textContent).toBe('Edited');
    expect(find<HTMLInputElement>('#pane-placeholder-0').value).toBe('me');
  });

  it('keeps the DOM when nothing changed', async () => {
    await open(prompt());
    const title = find('.pane-title');
    apiGet.mockResolvedValueOnce(prompt());
    await refreshPane();
    expect(find('.pane-title')).toBe(title);
  });

  it('turns to not found when a refresh gets a 404', async () => {
    await open(prompt());
    apiGet.mockRejectedValueOnce(notFound());
    await refreshPane();
    expect(getPaneState()).toBe('not-found');
  });

  it('reflects a favourite toggle', async () => {
    await open(prompt());
    setPaneFavorite('1', true);
    expect(find('.favorite-btn').getAttribute('aria-pressed')).toBe('true');
    setPaneFavorite('2', false);
    expect(find('.favorite-btn').getAttribute('aria-pressed')).toBe('true');
  });

  it('un-favourites a stored favourite from the pane star', async () => {
    // A refusal would put the star straight back; here the request succeeds.
    vi.mocked(handlers.onFavoriteToggle).mockResolvedValueOnce(false);
    await open(prompt({ favorite: true }));
    const star = find<HTMLButtonElement>('.favorite-btn');
    expect(star.getAttribute('aria-pressed')).toBe('true');

    star.click();
    await vi.waitFor(() =>
      expect(handlers.onFavoriteToggle).toHaveBeenLastCalledWith('prompt', '1', false)
    );
    // The star shows the new state at once, before the request settles.
    expect(star.getAttribute('aria-pressed')).toBe('false');
  });

  it('follows the stored value the server returns', async () => {
    vi.mocked(handlers.onFavoriteToggle).mockResolvedValueOnce(true);
    await open(prompt({ favorite: false }));

    find<HTMLButtonElement>('.favorite-btn').click();
    await vi.waitFor(() =>
      expect(handlers.onFavoriteToggle).toHaveBeenCalledWith('prompt', '1', true)
    );
    expect(find('.favorite-btn').getAttribute('aria-pressed')).toBe('true');
  });

  it('un-favourites a skill from the pane star', async () => {
    vi.mocked(handlers.onFavoriteToggle).mockResolvedValueOnce(false);
    promptCache['7'] = {
      id: 7,
      item_type: 'skill',
      title: 'PDF report builder',
      description: 'Builds a report.',
      category: 'Ops',
      tags: ['pdf'],
      file_count: 4,
      favorite: true,
      updated_at: null,
      created_at: null,
    } as unknown as SkillSummary;
    selectSkillByKeyboard('7');

    find<HTMLButtonElement>('.favorite-btn').click();
    await vi.waitFor(() =>
      expect(handlers.onFavoriteToggle).toHaveBeenCalledWith('skill', '7', false)
    );
    expect(find('.favorite-btn').getAttribute('aria-pressed')).toBe('false');
  });

  it('returns to nothing selected when the selection is cleared', async () => {
    await open(prompt());
    clearSelection();
    expect(getPaneState()).toBe('nothing-selected');
  });

  it('keeps the loaded body when a list summary arrives', async () => {
    await open(prompt());
    syncPaneSummary('1', {
      ...prompt(),
      title: 'Updated title',
      prompt: null,
    } as unknown as PromptResponse);

    expect(find('.pane-title').textContent).toBe('Updated title');
    expect(find('.pane-content').textContent).toContain('For [AUDIENCE]');
  });

  it('uses the latest merged prompt in pane action handlers', async () => {
    await open(prompt());
    syncPaneSummary('1', {
      ...prompt(),
      title: 'Updated title',
      prompt: 'Updated body for [AUDIENCE].',
    } as unknown as PromptResponse);

    find<HTMLButtonElement>('.share-btn').click();
    expect(handlers.onShare).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Updated title', prompt: 'Updated body for [AUDIENCE].' })
    );
    find<HTMLButtonElement>('.history-btn').click();
    expect(handlers.onShowHistory).toHaveBeenLastCalledWith(1, 'Updated title');
  });

  it('clears the current item after a refresh returns not found', async () => {
    await open(prompt());
    apiGet.mockRejectedValueOnce(notFound());
    await refreshPane();

    expect(getPaneState()).toBe('not-found');
    expect(currentPaneItem()).toBeNull();
    document.dispatchEvent(new CustomEvent('language-changed'));
    expect(getPaneState()).toBe('not-found');
    expect(pane().textContent).not.toContain('Blog post outline');
  });

  it('redraws in the new language', async () => {
    await open(prompt());
    const title = find('.pane-title');
    document.dispatchEvent(new CustomEvent('language-changed'));
    expect(find('.pane-title')).not.toBe(title);
  });
});

describe('keyboard and the actions menu', () => {
  const escape = (target: HTMLElement): void => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  };

  beforeEach(() => {
    document.getElementById('prompts-list')!.innerHTML =
      '<li class="prompt-item" data-id="1" data-nav-label="Blog"><a class="row-link" href="/prompts/1">Blog</a></li>';
  });

  it('returns focus to the open row on Escape', async () => {
    await open(prompt());
    escape(find('.pane-title'));
    expect(document.activeElement?.classList.contains('row-link')).toBe(true);
  });

  it('lets an open menu use Escape first', async () => {
    await open(prompt());
    const trigger = find<HTMLButtonElement>('.pane-menu-btn');
    trigger.click();
    const menu = find('.pane-menu-list');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    escape(document.activeElement as HTMLElement);
    expect(menu.classList.contains('hidden')).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });

  it('moves through the menu with the arrow, Home and End keys', async () => {
    await open(prompt());
    const trigger = find<HTMLButtonElement>('.pane-menu-btn');
    const press = (target: HTMLElement, key: string): void => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    };
    press(trigger, 'ArrowDown');
    const items = Array.from(pane().querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const menu = find('.pane-menu-list');
    expect(document.activeElement).toBe(items[0]);
    press(menu, 'ArrowUp');
    expect(document.activeElement).toBe(items.at(-1));
    press(menu, 'Home');
    expect(document.activeElement).toBe(items[0]);
    press(menu, 'End');
    expect(document.activeElement).toBe(items.at(-1));
    press(menu, 'ArrowDown');
    expect(document.activeElement).toBe(items[0]);
    press(menu, 'Tab');
    expect(menu.classList.contains('hidden')).toBe(true);
  });

  it('closes the menu on an outside click and after picking an entry', async () => {
    await open(prompt());
    const trigger = find<HTMLButtonElement>('.pane-menu-btn');
    trigger.click();
    document.body.click();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.click();
    find<HTMLButtonElement>('.history-btn').click();
    expect(find('.pane-menu-list').classList.contains('hidden')).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });
});

describe('full screen below lg', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false }))
    );
    document.getElementById('prompts-list')!.innerHTML =
      '<li class="prompt-item" data-id="1" data-nav-label="Blog"><a class="row-link" href="/prompts/1">Blog</a></li>';
  });

  it('marks the page, takes focus, and restores the list position on Back', async () => {
    Object.defineProperty(window, 'scrollY', { value: 420, configurable: true });
    await open(prompt());
    expect(document.body.hasAttribute('data-pane-open')).toBe(true);
    expect(document.activeElement).toBe(find('.pane-title'));

    clearSelection('back');
    expect(document.body.hasAttribute('data-pane-open')).toBe(false);
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 420);
    expect(document.activeElement?.classList.contains('row-link')).toBe(true);
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  });

  it('goes back on Escape', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    await open(prompt());
    find('.pane-title').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    expect(back).toHaveBeenCalled();
    back.mockRestore();
  });
});

describe('recovering from offline and failed loads', () => {
  const goOffline = (offline: boolean): void => {
    Object.defineProperty(navigator, 'onLine', { value: !offline, configurable: true });
  };

  async function openUnavailable(): Promise<void> {
    goOffline(true);
    apiGet.mockRejectedValueOnce(new TypeError('offline'));
    selectByPointer('1');
    await flush();
    expect(getPaneState()).toBe('offline-not-found');
    goOffline(false);
  }

  it('loads again when the same row is picked', async () => {
    await openUnavailable();
    apiGet.mockResolvedValueOnce(prompt());
    selectByPointer('1');
    await flush();
    expect(getPaneState()).toBe('ready');
  });

  it('loads again when the connection returns', async () => {
    await openUnavailable();
    apiGet.mockResolvedValueOnce(prompt());
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(getPaneState()).toBe('ready');
  });

  it('shows the prompt once the cached list delivers it', async () => {
    await openUnavailable();
    goOffline(true);
    promptCache['1'] = prompt();
    setPaneListEmpty(false);
    expect(getPaneState()).toBe('ready');
  });

  it('offers Retry when a refresh that replaced a load fails', async () => {
    apiGet.mockReturnValueOnce(new Promise(() => {}));
    selectByPointer('1');
    apiGet.mockRejectedValueOnce(new APIRequestError(500, { detail: 'boom' }));
    await refreshPane();
    expect(getPaneState()).toBe('load-error');
  });
});

describe('focus when the pane is redrawn', () => {
  it('stays in the pane through Retry', async () => {
    apiGet.mockRejectedValueOnce(new APIRequestError(500, { detail: 'boom' }));
    selectByPointer('1');
    await flush();
    apiGet.mockResolvedValueOnce(prompt());
    find('.pane-action').focus();
    find('.pane-action').click();
    await flush();
    expect(document.activeElement).toBe(find('.pane-title'));
  });

  it('stays in the pane after Back to the library', async () => {
    apiGet.mockRejectedValueOnce(notFound());
    selectByPointer('9');
    await flush();
    find('.pane-action').focus();
    find('.pane-action').click();
    expect(getPaneState()).toBe('nothing-selected');
    expect(document.activeElement).toBe(find('.pane-title'));
  });
});
