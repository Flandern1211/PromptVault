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

const showNotificationMock = vi.fn();
vi.mock('@/utils/notifications', () => ({
  showNotification: (...args: unknown[]) => showNotificationMock(...args),
}));

import { copyPromptWithVersion, setPromptEditorRefreshCallbacks } from '../prompt-crud';

const COPY_URL = '/api/prompts/1/copy-with-version';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('copyPromptWithVersion', () => {
  const fetchMock = vi.fn();
  const writeText = vi.fn(() => Promise.resolve());
  const callbacks = {
    loadPrompts: vi.fn(),
    loadTags: vi.fn(),
    onItemChanged: vi.fn(),
    onItemGone: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    setPromptEditorRefreshCallbacks(callbacks);
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    // Node's own localStorage global is undefined here and hides the jsdom one.
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
    Object.assign(navigator, { clipboard: { writeText } });
    sessionStorage.setItem('refresh_token', 'old-refresh');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it('refreshes an expired token and copies on the retry', async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { detail: 'Invalid or expired access token' }))
      .mockResolvedValueOnce(json(200, { access_token: 'a', refresh_token: 'r' }))
      .mockResolvedValueOnce(json(200, { content: 'stamped body', semantic_version: '1.0.0' }));

    await copyPromptWithVersion('1');

    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      COPY_URL,
      '/api/auth/refresh',
      COPY_URL,
    ]);
    expect(writeText).toHaveBeenCalledWith('stamped body');
    expect(showNotificationMock).toHaveBeenCalledWith('version.copiedWithMetadata', 'success');
    expect(showNotificationMock).not.toHaveBeenCalledWith('messages.copyFailed', 'error');
    expect(callbacks.onItemChanged).toHaveBeenCalled();
  });

  it('explains that a version label is missing', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { error: 'no_version_set' }));

    await copyPromptWithVersion('1');

    expect(writeText).not.toHaveBeenCalled();
    expect(showNotificationMock).toHaveBeenCalledWith('version.noVersionForCopy', 'error');
  });

  it('reports a failed copy when the prompt is not available', async () => {
    fetchMock.mockResolvedValueOnce(json(404, { detail: 'Prompt with ID 1 not found' }));

    await copyPromptWithVersion('1');

    expect(writeText).not.toHaveBeenCalled();
    expect(showNotificationMock).toHaveBeenCalledWith('messages.copyFailed', 'error');
    expect(callbacks.onItemGone).toHaveBeenCalledWith('1');
  });
});
