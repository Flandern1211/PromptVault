/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: {
    t: vi.fn((key: string, options?: Record<string, string | number>) => {
      if (options && 'version' in options) return `${key}:${String(options['version'])}`;
      if (options && 'number' in options) return `${key}:${String(options['number'])}`;
      if (options && 'count' in options) return `${key}:${String(options['count'])}`;
      if (options && 'size' in options) return `${key}:${String(options['size'])}`;
      return key;
    }),
    language: 'en',
  },
}));

const listMock = vi.fn();
const getMock = vi.fn();
const fileMock = vi.fn();
const restoreMock = vi.fn();
const updateMessageMock = vi.fn();
vi.mock('../skill-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../skill-api')>();
  return {
    ...actual,
    listSkillVersions: (...args: unknown[]) => listMock(...args),
    getSkillVersion: (...args: unknown[]) => getMock(...args),
    getSkillVersionFileContent: (...args: unknown[]) => fileMock(...args),
    restoreSkillVersion: (...args: unknown[]) => restoreMock(...args),
    updateSkillVersionMessage: (...args: unknown[]) => updateMessageMock(...args),
  };
});

const notifyMock = vi.fn();
vi.mock('@/utils/notifications', () => ({
  showNotification: (...args: unknown[]) => notifyMock(...args),
}));

import { APIRequestError } from '@/utils/api';
import { createSkillVersionsPanel } from '../skill-versions';
import type { SkillDetail, SkillVersionDetail, SkillVersionSummary } from '../skill-api';
import fixture from './fixtures/skill-versions.json';

const skill = (currentVersion = 3): SkillDetail =>
  ({
    ...fixture.restoredSkill,
    current_version_number: currentVersion,
  }) as SkillDetail;
const detail = (number: number): SkillVersionDetail =>
  number === 3
    ? (fixture.detail as SkillVersionDetail)
    : ({
        ...fixture.detail,
        version_number: number,
        version_id: fixture.list[2]?.version_id,
        parent_version_number: number > 1 ? number - 1 : null,
        semantic_version: null,
        message: 'Import',
        created_at: '2026-12-18T10:00:00Z',
        file_count: 3,
        total_bytes: 2128,
        source_archive_name: 'pdf-tools.zip',
        skill_md: `# version ${number}`,
        is_current: false,
      } as SkillVersionDetail);

const q = <T extends Element = HTMLElement>(selector: string): T =>
  document.querySelector(selector) as T;

// The stored descriptions per version, so the mocked API reflects an edit.
let storedMessages: Record<number, string | null> = {};

const listing = (): SkillVersionSummary[] =>
  fixture.list.map((entry) => ({
    ...entry,
    message:
      entry.version_number in storedMessages ? storedMessages[entry.version_number] : entry.message,
  })) as SkillVersionSummary[];

const detailWithStored = (number: number): SkillVersionDetail => {
  const base = detail(number);
  const stored = storedMessages[number];
  return stored === undefined ? base : { ...base, message: stored };
};

beforeEach(() => {
  document.body.innerHTML = '';
  for (const mock of [listMock, getMock, fileMock, restoreMock, updateMessageMock, notifyMock]) {
    mock.mockReset();
  }
  storedMessages = {};
  listMock.mockImplementation(() => Promise.resolve(listing()));
  getMock.mockImplementation((_id: number, number: number) =>
    Promise.resolve(detailWithStored(number))
  );
  fileMock.mockResolvedValue({
    path: 'new.txt',
    size: 30,
    is_text: true,
    truncated: false,
    text: 'brand new',
  });
  restoreMock.mockResolvedValue(skill(4));
  updateMessageMock.mockImplementation((_id: number, number: number, message: string) => {
    storedMessages[number] = message;
    return Promise.resolve(detailWithStored(number));
  });
});

describe('createSkillVersionsPanel', () => {
  it('lists versions, highlights the current one and previews historical files read-only', async () => {
    const handle = createSkillVersionsPanel(skill());
    document.body.appendChild(handle.element);

    await vi.waitFor(() =>
      expect(document.querySelectorAll('.skill-versions .version-item')).toHaveLength(3)
    );
    const current = q<HTMLElement>('[data-version-number="3"]');
    expect(current.textContent).toContain('skills.versions.current');
    expect(current.textContent).toContain('1.2.0');
    expect(current.getAttribute('aria-current')).toBe('true');

    await vi.waitFor(() =>
      expect(q('.viewer-text')?.textContent).toContain('Fresh pelican instructions.')
    );
    expect(q('.skill-file-tree')).not.toBeNull();
    expect(q('.viewer-download')).toBeNull();
    expect(q<HTMLAnchorElement>('.skill-versions a[download]').href).toContain(
      '/api/skills/7/versions/3/download'
    );

    q<HTMLButtonElement>('[data-version-number="2"] .version-select-btn').click();
    await vi.waitFor(() => expect(q('.viewer-text')?.textContent).toContain('version 2'));
    expect(q('.version-detail-head h3')?.textContent).toBe('skills.versions.label:1.1');
    expect(getMock).toHaveBeenLastCalledWith(7, 2);
  });

  it('loads a selected historical file through the version endpoint', async () => {
    const handle = createSkillVersionsPanel(skill());
    document.body.appendChild(handle.element);
    await vi.waitFor(() =>
      expect(q('.viewer-text')?.textContent).toContain('Fresh pelican instructions.')
    );

    const file = q<HTMLElement>('[role="treeitem"][data-path="new.txt"] .tree-row');
    file.click();
    await vi.waitFor(() => expect(q('.viewer-text')?.textContent).toBe('brand new'));
    expect(fileMock).toHaveBeenCalledWith(7, 3, 'new.txt');
  });

  it('requires confirmation before restore and reports the appended version', async () => {
    const onRestored = vi.fn();
    const handle = createSkillVersionsPanel(skill(), { onRestored });
    document.body.appendChild(handle.element);
    await vi.waitFor(() =>
      expect(q('.viewer-text')?.textContent).toContain('Fresh pelican instructions.')
    );

    // Restore is only offered on historical versions, never on the current one.
    expect(q('.version-restore-btn')).toBeNull();
    q<HTMLElement>('[data-version-number="2"] .version-select-btn').click();
    await vi.waitFor(() => expect(q('.version-restore-btn')).not.toBeNull());
    q<HTMLButtonElement>('.version-restore-btn').click();
    const dialog = q<HTMLElement>('[role="dialog"]');
    expect(dialog.textContent).toContain('skills.versions.restoreConfirm');
    expect(restoreMock).not.toHaveBeenCalled();

    const confirm = Array.from(dialog.querySelectorAll('button')).find((node) =>
      node.textContent?.startsWith('skills.versions.restoreTo')
    ) as HTMLButtonElement;
    confirm.click();
    await vi.waitFor(() => expect(restoreMock).toHaveBeenCalledWith(7, 2, undefined));
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledWith(skill(4)));
    expect(notifyMock).toHaveBeenCalledWith(
      'skills.versions.restoreSuccessFrom:skills.versions.label:1.1',
      'success'
    );
    expect(listMock.mock.calls.length).toBeGreaterThan(1);
  });

  it('shows a permission error when restore is forbidden', async () => {
    restoreMock.mockRejectedValue(
      new APIRequestError(403, { detail: { code: 'unknown', message: 'no' } } as never)
    );
    const handle = createSkillVersionsPanel(skill());
    document.body.appendChild(handle.element);
    await vi.waitFor(() =>
      expect(q('.viewer-text')?.textContent).toContain('Fresh pelican instructions.')
    );

    q<HTMLElement>('[data-version-number="2"] .version-select-btn').click();
    await vi.waitFor(() => expect(q('.version-restore-btn')).not.toBeNull());
    q<HTMLButtonElement>('.version-restore-btn').click();
    const dialog = q<HTMLElement>('[role="dialog"]');
    const confirm = Array.from(dialog.querySelectorAll('button')).find((node) =>
      node.textContent?.startsWith('skills.versions.restoreTo')
    ) as HTMLButtonElement;
    confirm.click();
    await vi.waitFor(() =>
      expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(
        'skills.versions.errors.forbidden'
      )
    );
    expect(confirm.disabled).toBe(false);
  });

  it('shows an empty state when there is no history', async () => {
    listMock.mockResolvedValue([]);
    const handle = createSkillVersionsPanel(skill());
    document.body.appendChild(handle.element);
    await vi.waitFor(() =>
      expect(q('.skill-versions').textContent).toContain('skills.versions.emptyTitle')
    );
    expect(q('.version-item')).toBeNull();
  });

  it('offers retry after a history load failure', async () => {
    listMock.mockRejectedValueOnce(new Error('offline'));
    const handle = createSkillVersionsPanel(skill());
    document.body.appendChild(handle.element);
    await vi.waitFor(() => expect(q('.skill-versions [role="alert"]')).not.toBeNull());
    q<HTMLButtonElement>('.version-list-retry').click();
    await vi.waitFor(() =>
      expect(document.querySelectorAll('.skill-versions .version-item')).toHaveLength(3)
    );
  });
});

describe('editing a version description', () => {
  it('offers the edit entry to the owner and saves the new description', async () => {
    const handle = createSkillVersionsPanel(skill());
    document.body.appendChild(handle.element);
    await vi.waitFor(() =>
      expect(q('.viewer-text')?.textContent).toContain('Fresh pelican instructions.')
    );

    const edit = q<HTMLButtonElement>('[data-edit-message="2"]');
    expect(edit).not.toBeNull();
    edit.click();

    const textarea = q<HTMLTextAreaElement>('textarea');
    expect(textarea.value).toBe('Replace files');
    textarea.value = 'Second round of notes';
    textarea.dispatchEvent(new Event('input'));

    q<HTMLButtonElement>('button.version-msg-save').click();
    await vi.waitFor(() =>
      expect(updateMessageMock).toHaveBeenCalledWith(7, 2, 'Second round of notes')
    );
    expect(notifyMock).toHaveBeenCalledWith('skills.versions.messageSaved', 'success');
    // The list shows the new description and the history was reloaded.
    await vi.waitFor(() =>
      expect(q('[data-version-number="2"]')?.closest('.version-item')?.textContent).toContain(
        'Second round of notes'
      )
    );
    expect(listMock.mock.calls.length).toBeGreaterThan(1);
  });

  it('keeps the description in the list and clears it when the field is emptied', async () => {
    const handle = createSkillVersionsPanel(skill());
    document.body.appendChild(handle.element);
    await vi.waitFor(() =>
      expect(q('.viewer-text')?.textContent).toContain('Fresh pelican instructions.')
    );

    q<HTMLButtonElement>('[data-edit-message="1"]').click();
    const textarea = q<HTMLTextAreaElement>('textarea');
    expect(textarea.value).toBe('Import');
    textarea.value = '';
    textarea.dispatchEvent(new Event('input'));
    q<HTMLButtonElement>('button.version-msg-save').click();
    await vi.waitFor(() => expect(updateMessageMock).toHaveBeenCalledWith(7, 1, ''));
  });

  it('shows the error and keeps the editor open when the save fails', async () => {
    updateMessageMock.mockRejectedValueOnce(new APIRequestError(422, { detail: [] } as never));
    const handle = createSkillVersionsPanel(skill());
    document.body.appendChild(handle.element);
    await vi.waitFor(() =>
      expect(q('.viewer-text')?.textContent).toContain('Fresh pelican instructions.')
    );

    q<HTMLButtonElement>('[data-edit-message="2"]').click();
    const textarea = q<HTMLTextAreaElement>('textarea');
    textarea.value = 'Too long';
    textarea.dispatchEvent(new Event('input'));
    q<HTMLButtonElement>('button.version-msg-save').click();

    await vi.waitFor(() =>
      expect(q('.skill-versions [role="alert"]')?.textContent).toBe('skills.errors.unknown')
    );
    expect(q('textarea')).not.toBeNull();
  });

  it('hides the edit entry from callers who may not restore', async () => {
    getMock.mockImplementation((_id: number, number: number) =>
      Promise.resolve({ ...detail(number), can_restore: false })
    );
    const handle = createSkillVersionsPanel(skill());
    document.body.appendChild(handle.element);
    await vi.waitFor(() =>
      expect(q('.viewer-text')?.textContent).toContain('Fresh pelican instructions.')
    );
    expect(q('[data-edit-message="2"]')).toBeNull();
  });
});
