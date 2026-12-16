/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: {
    t: vi.fn((key: string) => key),
    language: 'en',
  },
}));

const apiFetchMock = vi.fn();
const apiDeleteWithHeadersMock = vi.fn();
const apiGetMock = vi.fn();
const apiFormWithHeadersMock = vi.fn();
vi.mock('@/utils/api', async (importOriginal) => ({
  APIRequestError: (await importOriginal<typeof import('@/utils/api')>()).APIRequestError,
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
  apiDeleteWithHeaders: (...args: unknown[]) => apiDeleteWithHeadersMock(...args),
  apiGet: (...args: unknown[]) => apiGetMock(...args),
  apiFormWithHeaders: (...args: unknown[]) => apiFormWithHeadersMock(...args),
}));

const confirmAsyncMock = vi.fn();
vi.mock('@/utils/dialogs', () => ({
  confirmAsync: (...args: unknown[]) => confirmAsyncMock(...args),
}));

const showNotificationMock = vi.fn();
vi.mock('@/utils/notifications', () => ({
  showNotification: (...args: unknown[]) => showNotificationMock(...args),
}));

import {
  copyPromptText,
  copyPromptWithVersion,
  deletePrompt,
  editPrompt,
  handlePromptSubmit,
  setPromptEditorRefreshCallbacks,
  syncEditorSaveState,
  setFavorite,
  type PromptEditorRefreshCallbacks,
} from '../prompt-crud';
import { promptCache } from '../prompt-list';
import { endPromptEditorSession, startPromptEditorSession } from '../prompt-editor-guard';
import { setSelectedTags } from '../tag-autocomplete';
import { APIRequestError } from '@/utils/api';
import { updateStaticTranslations } from '@/utils/i18n';
import type { PromptResponse } from '@/types/api/responses';

function makeCallbacks(): PromptEditorRefreshCallbacks {
  return {
    loadPrompts: vi.fn(async () => {}),
    loadTags: vi.fn(async () => {}),
    setPaginationControlsVisible: vi.fn(),
  };
}

function makePrompt(overrides: Partial<PromptResponse> = {}): PromptResponse {
  return {
    id: 1,
    title: 'Title',
    prompt: 'Body text',
    category: 'general',
    tags: [],
    note: '',
    favorite: false,
    user_id: 'u1',
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

afterEach(() => {
  endPromptEditorSession();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('editor save state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = `
      <form id="prompt-form">
        <input name="title" value="Title" />
        <textarea name="prompt">Body</textarea>
        <input id="prompt-tags" name="tags" type="hidden" />
        <input id="prompt-tags-input" />
        <div id="tag-chips"></div>
      </form>
      <span id="editor-save-state"></span>`;
    startPromptEditorSession();
  });

  it('tracks the real form diff and returns to idle after undo', () => {
    const form = document.getElementById('prompt-form') as HTMLFormElement;
    form.addEventListener('input', syncEditorSaveState);
    const title = form.querySelector<HTMLInputElement>('input[name="title"]')!;

    title.value = 'Changed';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.getElementById('editor-save-state')?.dataset.state).toBe('dirty');

    title.value = 'Title';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.getElementById('editor-save-state')?.dataset.state).toBe('idle');
  });

  it('claims "All changes saved" only once the edit has a baseline', async () => {
    endPromptEditorSession();
    // The edit path fills the real fields; the baseline comes from the form.
    document.body.insertAdjacentHTML(
      'beforeend',
      `<button id="edit-btn">Edit</button>
      <div id="prompt-editor" class="hidden">
        <input id="prompt-title" />
        <textarea id="prompt-content"></textarea>
        <input id="prompt-category" />
        <input id="commit-message" />
        <input id="semantic-version" />
      </div>`
    );
    setPromptEditorRefreshCallbacks(makeCallbacks());
    apiGetMock.mockResolvedValueOnce(makePrompt({ title: 'Loaded', prompt: 'Body' }));

    await editPrompt('1');

    const label = document.getElementById('editor-save-state')!;
    // The session starts from the filled form, so the label reads idle at
    // the end and never sits on a stale "saved" from before the load.
    expect(label.dataset.state).toBe('idle');
    expect(label.textContent).toBe('prompt.editorIdle');
    // And a change after the load is noticed from that baseline.
    const title = document.querySelector<HTMLInputElement>('#prompt-form input[name="title"]')!;
    title.value = 'Changed';
    syncEditorSaveState();
    expect(label.dataset.state).toBe('dirty');
  });

  it('keeps the dirty state translated after a language refresh', () => {
    const form = document.getElementById('prompt-form') as HTMLFormElement;
    const title = form.querySelector<HTMLInputElement>('input[name="title"]')!;
    title.value = 'Changed';
    syncEditorSaveState();
    const label = document.getElementById('editor-save-state')!;
    expect(label.dataset.state).toBe('dirty');
    expect(label.dataset.i18n).toBe('prompt.editorDirty');

    updateStaticTranslations();
    expect(label.dataset.state).toBe('dirty');
    expect(label.dataset.i18n).toBe('prompt.editorDirty');
    expect(label.textContent).toBe('prompt.editorDirty');
  });

  it('tracks tag chips and their removal through the hidden field', () => {
    const form = document.getElementById('prompt-form') as HTMLFormElement;
    form.addEventListener('input', syncEditorSaveState);

    setSelectedTags(['alpha']);
    expect((document.getElementById('prompt-tags') as HTMLInputElement)?.value).toBe('alpha');
    expect(document.getElementById('editor-save-state')?.dataset.state).toBe('dirty');

    setSelectedTags([]);
    expect((document.getElementById('prompt-tags') as HTMLInputElement)?.value).toBe('');
    expect(document.getElementById('editor-save-state')?.dataset.state).toBe('idle');
  });
});

describe('copyPromptText', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML =
      '<button class="copy-btn" data-id="1"><svg></svg><span data-copy-label>Copy</span></button>';
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn(() => Promise.resolve()) },
    });
  });

  it('copies the text and confirms on the button without losing its icon', async () => {
    expect(await copyPromptText('the body', '1')).toBe(true);

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('the body');
    expect(document.querySelector('[data-copy-label]')?.textContent).toBe('messages.copied');
    expect(document.querySelector('.copy-btn svg')).not.toBeNull();
    expect(showNotificationMock).toHaveBeenCalledWith('messages.copied', 'success', 2500);
  });

  it("writes the result into the row's visible label and the pane's hidden one", async () => {
    // The row's label is shown on hover/focus; the pane's is read out only.
    document.body.insertAdjacentHTML(
      'beforeend',
      '<button class="copy-btn" data-id="1"><svg></svg>' +
        '<span class="copy-label sr-only" data-copy-label aria-live="polite"></span></button>'
    );
    const [paneLabel, rowLabel] = Array.from(
      document.querySelectorAll<HTMLElement>('[data-copy-label]')
    );

    expect(await copyPromptText('the body', '1')).toBe(true);

    expect(rowLabel?.textContent).toBe('messages.copied');
    expect(paneLabel?.textContent).toBe('messages.copied');
  });

  it('shows copy-failed feedback when the clipboard is blocked', async () => {
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn(() => Promise.reject(new Error('blocked'))) },
    });
    document.execCommand = vi.fn(() => false);

    expect(await copyPromptText('the body', '1')).toBe(false);

    expect(showNotificationMock).toHaveBeenCalledWith('messages.copyFailed', 'error', 2500);
  });

  it('keeps the current scroll and focus when the clipboard fallback is used', async () => {
    Object.assign(navigator, { clipboard: undefined });
    document.execCommand = vi.fn(() => true);
    const button = document.querySelector<HTMLButtonElement>('.copy-btn')!;
    button.focus();
    Object.defineProperty(window, 'scrollX', { configurable: true, value: 10 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 20 });
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');

    expect(await copyPromptText('the body', '1')).toBe(true);

    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(scrollTo).toHaveBeenCalledWith(10, 20);
    expect(document.querySelector('.clipboard-helper')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

describe('copyPromptWithVersion', () => {
  const callbacks = { ...makeCallbacks(), onItemGone: vi.fn(), onItemChanged: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    setPromptEditorRefreshCallbacks(callbacks);
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn(() => Promise.resolve()) },
    });
  });

  const respond = (status: number, body: unknown = {}): void => {
    if (status === 200) apiFetchMock.mockResolvedValue(body);
    else apiFetchMock.mockRejectedValue(new APIRequestError(status, { detail: 'refused' }));
  };

  it('substitutes the values filled in the pane and leaves the others', async () => {
    respond(200, { content: 'v1.0.0 for [AUDIENCE] in {TONE}', semantic_version: '1.0.0' });

    await copyPromptWithVersion('1', new Map([['[AUDIENCE]', 'testers']]));

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('v1.0.0 for testers in {TONE}');
    expect(callbacks.onItemChanged).toHaveBeenCalled();
  });

  it('asks for a version when the prompt has none', async () => {
    respond(409);
    await copyPromptWithVersion('1');
    expect(showNotificationMock).toHaveBeenCalledWith('version.noVersionForCopy', 'error');
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  });

  it('reports a prompt that is gone', async () => {
    respond(404);
    await copyPromptWithVersion('1');
    expect(callbacks.onItemGone).toHaveBeenCalledWith('1');
    expect(showNotificationMock).toHaveBeenCalledWith('messages.copyFailed', 'error');
  });
});

describe('deletePrompt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    apiFormWithHeadersMock.mockReset();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    setPromptEditorRefreshCallbacks(makeCallbacks());
  });

  it('does nothing when the user cancels the confirmation', async () => {
    confirmAsyncMock.mockResolvedValueOnce(false);

    await deletePrompt('1');

    expect(apiDeleteWithHeadersMock).not.toHaveBeenCalled();
  });

  it('deletes and refreshes the list when confirmed', async () => {
    confirmAsyncMock.mockResolvedValueOnce(true);
    apiDeleteWithHeadersMock.mockResolvedValueOnce(new Headers());
    const callbacks = makeCallbacks();
    setPromptEditorRefreshCallbacks(callbacks);

    await deletePrompt('1');

    expect(apiDeleteWithHeadersMock).toHaveBeenCalledWith('/api/prompts/1');
    expect(callbacks.loadPrompts).toHaveBeenCalled();
    expect(callbacks.loadTags).toHaveBeenCalled();
  });

  it('shows an error notification when the delete call fails', async () => {
    confirmAsyncMock.mockResolvedValueOnce(true);
    apiDeleteWithHeadersMock.mockRejectedValueOnce(new Error('boom'));

    await deletePrompt('1');

    expect(showNotificationMock).toHaveBeenCalledWith('messages.error', 'error');
  });
});

describe('editPrompt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(promptCache)) delete promptCache[key];
    setPromptEditorRefreshCallbacks(makeCallbacks());
    document.body.innerHTML = `
      <div id="prompt-editor" class="hidden"></div>
      <div id="prompts-list"></div>
      <div id="pull-refresh-toolbar"></div>
      <input id="prompt-title" />
      <textarea id="prompt-content"></textarea>
      <input id="prompt-category" />
      <input id="commit-message" />
      <input id="semantic-version" />
      <form id="prompt-form"></form>
      <span id="editor-save-state"></span>
    `;
  });

  it('does not add a prompt the list does not hold', async () => {
    apiGetMock.mockResolvedValueOnce(makePrompt({ id: 9 }));

    await editPrompt('9');

    expect(promptCache['9']).toBeUndefined();
  });

  it('marks the row and keeps focus there when the body cannot be fetched', async () => {
    document.body.innerHTML = `
      <div id="prompt-editor" class="hidden"></div>
      <ul id="prompts-list">
        <li class="prompt-item" data-id="5">
          <a class="row-link" href="/prompts/5">Row</a>
        </li>
      </ul>
      <p id="library-result-count"></p>`;
    apiGetMock.mockRejectedValueOnce(new APIRequestError(500, { detail: 'boom' }));

    await editPrompt('5');

    const row = document.querySelector('.prompt-item')!;
    expect(row.getAttribute('aria-busy')).toBe('true');
    expect(document.getElementById('library-result-count')?.textContent).toBe(
      'prompt.editLoadFailed'
    );
    expect(document.activeElement).toBe(row.querySelector('.row-link'));
    expect(document.getElementById('prompt-editor')?.classList.contains('hidden')).toBe(true);
  });

  it('clears the busy mark once the body is fetched', async () => {
    document.body.innerHTML = `
      <div id="prompt-editor" class="hidden"></div>
      <ul id="prompts-list">
        <li class="prompt-item" data-id="5" aria-busy="true">
          <a class="row-link" href="/prompts/5">Row</a>
        </li>
      </ul>
      <input id="prompt-title" /><textarea id="prompt-content"></textarea>
      <input id="prompt-category" /><input id="commit-message" /><input id="semantic-version" />
      <div id="tag-chips"></div><form id="prompt-form"></form><span id="editor-save-state"></span>`;
    apiGetMock.mockResolvedValueOnce(makePrompt({ id: 5 }));

    await editPrompt('5');

    expect(document.querySelector('.prompt-item')?.hasAttribute('aria-busy')).toBe(false);
  });

  it('populates the form fields from the fetched prompt', async () => {
    apiGetMock.mockResolvedValueOnce(
      makePrompt({ title: 'Loaded title', prompt: 'Loaded body', category: 'writing' })
    );

    await editPrompt('7');

    expect((document.getElementById('prompt-title') as HTMLInputElement).value).toBe(
      'Loaded title'
    );
    expect((document.getElementById('prompt-content') as HTMLTextAreaElement).value).toBe(
      'Loaded body'
    );
    const form = document.getElementById('prompt-form') as HTMLFormElement;
    expect(form.dataset.mode).toBe('edit');
    expect(form.dataset.id).toBe('7');
    expect(document.getElementById('editor-save-state')?.dataset.state).toBe('idle');
  });
});

describe('handlePromptSubmit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    setPromptEditorRefreshCallbacks(makeCallbacks());
    apiGetMock.mockResolvedValue({ items: [] });
    document.body.innerHTML = `
      <div id="prompt-editor" class="hidden"></div>
      <form id="prompt-form">
        <input name="title" value="Title" />
        <textarea name="prompt">Body</textarea>
        <input id="prompt-tags" name="tags" value="" />
        <input id="prompt-tags-input" value="" />
        <button id="save-prompt-btn" type="submit" data-i18n="actions.save"><svg></svg></button>
      </form>
      <span id="editor-save-state"></span>`;
    startPromptEditorSession();
  });

  it('shows Saving on the button itself and emits one downgrade warning', async () => {
    let resolveSubmit!: (value: { data: { prompt_id: number }; headers: Headers }) => void;
    apiFormWithHeadersMock.mockImplementationOnce(
      () =>
        new Promise<{ data: { prompt_id: number }; headers: Headers }>((resolve) => {
          resolveSubmit = resolve;
        })
    );
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const form = document.getElementById('prompt-form') as HTMLFormElement;
    const event = new SubmitEvent('submit', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'currentTarget', { value: form });
    const pending = handlePromptSubmit(event);
    const button = document.getElementById('save-prompt-btn') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.querySelector('span')?.textContent).toBe('prompt.saving');

    expect(apiFormWithHeadersMock).toHaveBeenCalledWith(
      'POST',
      '/api/prompts',
      expect.any(FormData)
    );
    expect(fetchMock).not.toHaveBeenCalled();
    resolveSubmit({
      data: { prompt_id: 1 },
      headers: new Headers({ 'Content-Type': 'application/json', 'X-Version-Downgrade': 'true' }),
    });
    await pending;

    expect(button.disabled).toBe(false);
    expect(button.querySelector('span')?.textContent).toBe('actions.save');
    expect(showNotificationMock).toHaveBeenCalledTimes(1);
    expect(showNotificationMock).toHaveBeenCalledWith('version.downgradeWarning', 'warning');
  });

  it('reports a gone prompt through the shared API error path', async () => {
    const gone = vi.fn();
    setPromptEditorRefreshCallbacks({ ...makeCallbacks(), onItemGone: gone });
    apiFormWithHeadersMock.mockRejectedValueOnce(
      new APIRequestError(404, { detail: 'prompt not found' })
    );
    const form = document.getElementById('prompt-form') as HTMLFormElement;
    form.dataset.mode = 'edit';
    form.dataset.id = '7';
    const event = new SubmitEvent('submit', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'currentTarget', { value: form });

    await handlePromptSubmit(event);

    expect(gone).toHaveBeenCalledWith('7');
    expect(showNotificationMock).toHaveBeenCalledWith('messages.error: prompt not found', 'error');
  });
});

describe('setFavorite', () => {
  const callbacks = { ...makeCallbacks(), onItemGone: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    setPromptEditorRefreshCallbacks(callbacks);
    for (const id of Object.keys(promptCache)) delete promptCache[id];
  });

  /** The list and the pane paint the click at once; a fake keeps this on the queue. */
  const painter = (id: string) =>
    vi.fn((favorite: boolean) => {
      (promptCache[id] as { favorite: boolean }).favorite = favorite;
    });

  it('asks for the opposite of the flag its star shows and sends it at once', async () => {
    promptCache['1'] = makePrompt({ favorite: false });
    const apply = painter('1');
    apiFetchMock.mockResolvedValueOnce({ favorite: true });

    expect(await setFavorite('1', 'prompt', apply)).toBe(true);

    // The star shows false, so the click asks for true and sends that value.
    expect(apply.mock.calls).toEqual([[true]]);
    expect(apiFetchMock).toHaveBeenCalledWith('/api/prompts/1/favorite', {
      method: 'PUT',
      body: JSON.stringify({ favorite: true }),
    });
  });

  it('stores an explicit value: asking again for the same flag stores it again', async () => {
    promptCache['1'] = makePrompt({ favorite: true });
    const apply = painter('1');
    apiFetchMock.mockResolvedValue({ favorite: false });

    await setFavorite('1', 'prompt', apply);
    // The flag on screen is false now, so the next click asks for true, and
    // the value it sends is the whole request: nothing is toggled server-side.
    await setFavorite('1', 'prompt', apply);

    expect(apiFetchMock.mock.calls.map((call) => (call[1] as { body: string }).body)).toEqual([
      JSON.stringify({ favorite: false }),
      JSON.stringify({ favorite: true }),
    ]);
  });

  it('puts the shown flag back when the first request fails', async () => {
    promptCache['3'] = makePrompt({ id: 3, favorite: true });
    const apply = vi.fn();
    apiFetchMock.mockRejectedValueOnce(new Error('failed'));

    expect(await setFavorite('3', 'prompt', apply)).toBe(true);

    // The click asked for false; with no earlier server answer, the flag it
    // started from comes back.
    expect(apply.mock.calls).toEqual([[false], [true]]);
    expect(callbacks.onItemGone).not.toHaveBeenCalled();
  });

  it('runs quick clicks of one item in order and ends on the stored value', async () => {
    promptCache['1'] = makePrompt({ favorite: false });
    const apply = painter('1');
    const resolvers: Array<(value: { favorite: boolean }) => void> = [];
    apiFetchMock.mockImplementation(
      () =>
        new Promise((resolve) => resolvers.push(resolve as (value: { favorite: boolean }) => void))
    );

    // Two clicks on a star that shows false: the first asks for true, and the
    // second, clicked before the first answered, asks for true again.
    const first = setFavorite('1', 'prompt', apply);
    const second = setFavorite('1', 'prompt', apply);
    await vi.waitFor(() => expect(resolvers).toHaveLength(1));
    resolvers[0]?.({ favorite: true });
    expect(await first).toBe(true);

    await vi.waitFor(() => expect(resolvers).toHaveLength(2));
    resolvers[1]?.({ favorite: true });
    expect(await second).toBe(true);
    expect(apiFetchMock.mock.calls.map((call) => (call[1] as { body: string }).body)).toEqual([
      JSON.stringify({ favorite: true }),
      JSON.stringify({ favorite: true }),
    ]);
  });

  it('keeps each queued click baseline and target after optimistic painting', async () => {
    promptCache['1'] = makePrompt({ favorite: false });
    const apply = painter('1');
    const resolvers: Array<(value: { favorite: boolean }) => void> = [];
    apiFetchMock.mockImplementation(
      () =>
        new Promise((resolve) => resolvers.push(resolve as (value: { favorite: boolean }) => void))
    );

    const first = setFavorite('1', 'prompt', apply, { before: false, target: true });
    apply(true);
    const second = setFavorite('1', 'prompt', apply, { before: true, target: false });
    await vi.waitFor(() => expect(resolvers).toHaveLength(1));
    resolvers[0]?.({ favorite: true });
    expect(await first).toBe(true);
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));
    resolvers[1]?.({ favorite: false });
    expect(await second).toBe(false);

    expect(apiFetchMock.mock.calls.map((call) => (call[1] as { body: string }).body)).toEqual([
      JSON.stringify({ favorite: true }),
      JSON.stringify({ favorite: false }),
    ]);
  });

  it('does not count an earlier settled click as pending after three rapid clicks', async () => {
    promptCache['1'] = makePrompt({ favorite: false });
    const apply = painter('1');
    const resolvers: Array<(value: { favorite: boolean }) => void> = [];
    apiFetchMock.mockImplementation(
      () =>
        new Promise((resolve) => resolvers.push(resolve as (value: { favorite: boolean }) => void))
    );

    const first = setFavorite('1', 'prompt', apply, { before: false, target: true });
    const second = setFavorite('1', 'prompt', apply, { before: true, target: false });
    const third = setFavorite('1', 'prompt', apply, { before: false, target: true });
    await vi.waitFor(() => expect(resolvers).toHaveLength(1));
    resolvers[0]?.({ favorite: true });
    expect(await first).toBe(true);
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));
    resolvers[1]?.({ favorite: false });
    expect(await second).toBe(false);
    await vi.waitFor(() => expect(resolvers).toHaveLength(3));
    resolvers[2]?.({ favorite: true });
    expect(await third).toBe(true);
  });

  it('a click queued behind a failed one keeps its own value', async () => {
    promptCache['1'] = makePrompt({ favorite: false });
    const apply = painter('1');
    const resolvers: Array<{ resolve: (value: { favorite: boolean }) => void }> = [];
    let calls = 0;
    apiFetchMock.mockImplementation(() => {
      calls += 1;
      if (calls === 1) return Promise.reject(new Error('failed'));
      return new Promise((resolve) =>
        resolvers.push({ resolve: resolve as (value: { favorite: boolean }) => void })
      );
    });

    // Both clicks see a star that shows false, so both ask for true.
    const first = setFavorite('1', 'prompt', apply);
    const second = setFavorite('1', 'prompt', apply);

    // The failed click has no authoritative value; the click waiting behind it
    // still asks for what it was clicked with, not for the flag put back.
    expect(await first).toBeNull();
    await vi.waitFor(() => expect(resolvers).toHaveLength(1));
    resolvers[0]?.resolve({ favorite: true });
    expect(await second).toBe(true);
    expect(apiFetchMock).toHaveBeenLastCalledWith('/api/prompts/1/favorite', {
      method: 'PUT',
      body: JSON.stringify({ favorite: true }),
    });
  });

  it('rolls a final failure back to the last server-confirmed value', async () => {
    promptCache['1'] = makePrompt({ favorite: false });
    const apply = painter('1');
    apiFetchMock.mockResolvedValueOnce({ favorite: true });
    expect(await setFavorite('1', 'prompt', apply, { before: false, target: true })).toBe(true);

    // The next click starts from an optimistic value that the server never
    // confirmed. Its failure must restore the last confirmed true value.
    apply(false);
    apiFetchMock.mockRejectedValueOnce(new Error('failed'));
    expect(await setFavorite('1', 'prompt', apply, { before: false, target: true })).toBe(true);
    expect(apply).toHaveBeenLastCalledWith(true);
  });

  it('reports a prompt that is gone', async () => {
    promptCache['1'] = makePrompt({ favorite: false });
    apiFetchMock.mockRejectedValueOnce(new APIRequestError(404, { detail: 'not found' }));

    await setFavorite('1', 'prompt', vi.fn());

    expect(callbacks.onItemGone).toHaveBeenCalledWith('1');
  });

  it('returns the stored value, even when it differs from the request', async () => {
    promptCache['2'] = makePrompt({ id: 2, favorite: false });
    apiFetchMock.mockResolvedValueOnce({ favorite: false });
    expect(await setFavorite('2', 'prompt', vi.fn())).toBe(false);
  });
});
