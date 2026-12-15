/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiGet, apiPostForm } from '@/utils/api';
import { createHistoryView } from '../versions';
import type { VersionSummary } from '@/types/api/responses';

vi.mock('@/utils/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/api')>()),
  apiGet: vi.fn(),
  apiPostForm: vi.fn(),
}));
vi.mock('@/utils/i18n', () => ({
  getCurrentLanguage: () => 'en',
  t: (key: string, values?: Record<string, unknown>) =>
    [key, ...Object.values(values ?? {})].join(' '),
}));
vi.mock('@/utils/notifications', () => ({ showNotification: vi.fn() }));

const snapshot = (number: number): VersionSummary => ({
  version_id: `snapshot-${number}`,
  version_number: number,
  timestamp: '2026-12-15T09:00:00Z',
  author: 'Camille',
  message: `Edited prompt ${number}`,
  parents: number > 1 ? [`snapshot-${number - 1}`] : [],
  semantic_version: null,
});
const page = (items: VersionSummary[], number = 1, hasNext = false) => ({
  items,
  page: number,
  page_size: 20,
  total: items.length,
  has_next: hasNext,
});

let abort: AbortController;
const onSelect = vi.fn();
const onRestored = vi.fn();

function open(canEdit = true, versionId = ''): HTMLElement {
  const view = createHistoryView({
    promptId: 5,
    canEdit,
    versionId,
    signal: abort.signal,
    onSelect,
    onRestored,
  });
  document.body.append(view);
  return view;
}

function click(view: HTMLElement, label: string): void {
  const button = Array.from(view.querySelectorAll('button')).find(
    (button) => button.textContent === label
  );
  expect(button).toBeDefined();
  button?.click();
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  abort = new AbortController();
  vi.mocked(apiGet).mockImplementation(async (url) => {
    if (url.endsWith('?page=1')) return page([snapshot(3), snapshot(2)], 1, true);
    if (url.endsWith('?page=2')) return page([snapshot(1)], 2);
    return { changes: { prompt: { old: 'Before', new: 'After' } } };
  });
});

afterEach(() => {
  abort.abort();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('reading pane version history', () => {
  it('uses dated, numbered entries, selects one at a time, and loads older snapshots on demand', async () => {
    const view = open();
    await vi.waitFor(() => expect(view.querySelector('ins')?.textContent).toContain('After'));
    expect(view.querySelector('ol')?.textContent).not.toContain('snapshot-');
    expect(view.querySelector('time')?.dateTime).toBe(snapshot(3).timestamp);
    expect(view.querySelector('[aria-pressed=true]')?.textContent).toContain('version.selected');
    expect(view.querySelector('[aria-pressed=true]')?.textContent).toContain('Camille');
    expect(apiGet).not.toHaveBeenCalledWith(expect.stringContaining('?page=2'), expect.anything());
    click(view, 'version.loadOlder');
    await vi.waitFor(() => expect(view.querySelectorAll('li')).toHaveLength(3));
    view.querySelector<HTMLButtonElement>('[data-version-id="snapshot-1"]')?.click();
    expect(onSelect).toHaveBeenLastCalledWith('snapshot-1');
    expect(view.querySelector('[aria-pressed=true]')?.textContent).toContain('version.number 1');
    await vi.waitFor(() => expect(view.querySelector('del')?.textContent).toContain('Before'));
  });

  it('loads a linked snapshot outside the first page without requesting every intervening page', async () => {
    vi.mocked(apiGet).mockImplementation(async (url) => {
      if (url.endsWith('?page=1')) return page([snapshot(22)], 1, true);
      if (url.endsWith('/snapshot-1')) return snapshot(1);
      return { changes: {} };
    });
    const view = open(false, 'snapshot-1');
    await vi.waitFor(() =>
      expect(view.querySelector('[aria-pressed=true]')?.textContent).toContain('version.number 1')
    );
    expect(view.textContent).not.toContain('version.restore');
    expect(apiGet).not.toHaveBeenCalledWith(expect.stringContaining('?page=2'), expect.anything());
  });

  it('names the snapshot in the confirmation and selects the new snapshot returned by restore', async () => {
    vi.mocked(apiPostForm).mockImplementation(async () => {
      vi.mocked(apiGet).mockResolvedValueOnce(page([snapshot(4), snapshot(3), snapshot(2)]));
      return { new_version_id: 'snapshot-4' };
    });
    const view = open(true, 'snapshot-2');
    await vi.waitFor(() => expect(view.querySelector('ins')).not.toBeNull());
    click(view, 'version.restore');
    expect(view.textContent).toContain('version.restoreQuestion 2');
    expect(view.textContent).toContain('version.revertWarning');
    click(view, 'version.restoreNumber 2');
    await vi.waitFor(() =>
      expect(view.querySelector('[aria-pressed=true]')?.textContent).toContain('version.number 4')
    );
    expect(apiPostForm).toHaveBeenCalledWith(
      '/api/prompts/5/versions/snapshot-2/revert',
      expect.any(FormData)
    );
    expect(onSelect).toHaveBeenLastCalledWith('snapshot-4');
    expect(onRestored).toHaveBeenCalledOnce();
  });
});
