/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => key), language: 'en' } }));

const apiGet = vi.fn();
vi.mock('@/utils/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/api')>()),
  apiGet: (...args: unknown[]) => apiGet(...args),
}));
vi.mock('../shared', () => ({ reportAppIssue: vi.fn() }));

import type { PromptResponse } from '@/types';
import { APIRequestError } from '@/utils/api';
import {
  createDisplayToggle,
  createRenderedLoader,
  DISPLAY_STORAGE_KEY,
  fillPromptContent,
  readStoredDisplay,
  storeDisplay,
} from '../prompt-display';

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function prompt(overrides: Partial<PromptResponse> = {}): PromptResponse {
  return {
    id: 3,
    item_type: 'prompt',
    title: 'T',
    prompt: '# Hi {WHO}',
    category: '',
    tags: [],
    note: '',
    favorite: false,
    user_id: 'u1',
    created_at: null,
    updated_at: '2026-12-01T10:00:00',
    semantic_version: null,
    ...overrides,
  };
}

beforeEach(() => {
  apiGet.mockReset();
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
});

describe('fillPromptContent', () => {
  const host = (): HTMLElement => document.createElement('div');

  it('shows raw text as text, with placeholders marked', () => {
    const target = host();
    fillPromptContent(target, '<b>x</b> {WHO}', new Map(), 'raw', null);
    expect(target.querySelector('b')).toBeNull();
    expect(target.textContent).toBe('<b>x</b> {WHO}');
    expect(target.querySelector('mark')?.dataset.token).toBe('{WHO}');
  });

  it('marks placeholders inside the rendered HTML, with filled values', () => {
    const target = host();
    const values = new Map([['{WHO}', 'Ada']]);
    fillPromptContent(target, '# Hi {WHO}', values, 'rendered', '<h1>Hi {WHO}</h1>');
    const mark = target.querySelector('.pane-rendered h1 mark') as HTMLElement;
    expect(mark.textContent).toBe('Ada');
    expect(mark.dataset.filled).toBe('true');
  });

  it('shows a loading status, then the raw text with a note on failure', () => {
    const target = host();
    fillPromptContent(target, 'plain', new Map(), 'rendered', null);
    expect(target.querySelector('[role="status"]')).not.toBeNull();
    fillPromptContent(target, 'plain', new Map(), 'rendered', false);
    expect(target.querySelector('.pane-rendered-error')).not.toBeNull();
    expect(target.querySelector('.pane-content')?.textContent).toBe('plain');
  });
});

describe('createDisplayToggle', () => {
  it('presses the current option and reports only a change', () => {
    const onChange = vi.fn();
    const group = createDisplayToggle('raw', onChange);
    const [raw, rendered] = Array.from(group.querySelectorAll('button'));
    expect(raw?.getAttribute('aria-pressed')).toBe('true');
    expect(rendered?.getAttribute('aria-pressed')).toBe('false');
    raw?.click();
    expect(onChange).not.toHaveBeenCalled();
    rendered?.click();
    expect(onChange).toHaveBeenCalledWith('rendered');
  });
});

describe('stored choice', () => {
  it('defaults to raw and remembers rendered', () => {
    expect(readStoredDisplay()).toBe('raw');
    storeDisplay('rendered');
    expect(localStorage.getItem(DISPLAY_STORAGE_KEY)).toBe('rendered');
    expect(readStoredDisplay()).toBe('rendered');
  });

  it('falls back to raw when storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(readStoredDisplay()).toBe('raw');
    expect(() => storeDisplay('rendered')).not.toThrow();
  });
});

describe('createRenderedLoader', () => {
  it('caches a rendering per prompt version', async () => {
    const onResult = vi.fn();
    const loader = createRenderedLoader(onResult);
    apiGet.mockResolvedValueOnce({ html: '<p>a</p>' });
    const item = prompt();
    expect(loader.get(item)).toBeNull();
    loader.request(item);
    await flush();
    expect(apiGet.mock.calls[0]?.[0]).toBe('/api/prompts/3/rendered');
    expect(onResult).toHaveBeenCalledWith(item, '<p>a</p>');
    expect(loader.get(item)).toBe('<p>a</p>');
    expect(loader.get(prompt({ updated_at: '2026-12-02T10:00:00' }))).toBeNull();
  });

  it('records a failure until retried', async () => {
    const onResult = vi.fn();
    const loader = createRenderedLoader(onResult);
    apiGet.mockRejectedValueOnce(new APIRequestError(500, { detail: 'x' }));
    const item = prompt();
    loader.request(item);
    await flush();
    expect(onResult).toHaveBeenCalledWith(item, false);
    expect(loader.get(item)).toBe(false);
    loader.retry(item);
    expect(loader.get(item)).toBeNull();
  });

  it('drops an aborted request', async () => {
    const onResult = vi.fn();
    const loader = createRenderedLoader(onResult);
    apiGet.mockImplementationOnce(
      (_url: string, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) =>
          options.signal.addEventListener('abort', () => reject(new Error('aborted')))
        )
    );
    loader.request(prompt());
    loader.reset();
    await flush();
    expect(onResult).not.toHaveBeenCalled();
  });
});
