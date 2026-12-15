/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: {
    t: vi.fn((key: string) => key),
    language: 'en',
  },
}));

const grantShareMock = vi.fn();
const searchUsersMock = vi.fn();
const listSharesMock = vi.fn();
const revokeShareMock = vi.fn();
const unGrandfatherPromptMock = vi.fn();
vi.mock('@/utils/api', () => ({
  grantShare: (...args: unknown[]) => grantShareMock(...args),
  searchUsers: (...args: unknown[]) => searchUsersMock(...args),
  listShares: (...args: unknown[]) => listSharesMock(...args),
  revokeShare: (...args: unknown[]) => revokeShareMock(...args),
  unGrandfatherPrompt: (...args: unknown[]) => unGrandfatherPromptMock(...args),
}));

const showNotificationMock = vi.fn();
vi.mock('@/utils/notifications', () => ({
  showNotification: (...args: unknown[]) => showNotificationMock(...args),
}));

import { createSharingPanel } from '../sharing-panel';

const PROMPT = { id: 42, title: 'Test prompt' };

function getInput(root: HTMLElement): HTMLInputElement {
  return root.querySelector('#sharing-user-input') as HTMLInputElement;
}

function getSelect(root: HTMLElement): HTMLSelectElement {
  return root.querySelector('#sharing-permission-select') as HTMLSelectElement;
}

function getSubmit(root: HTMLElement): HTMLButtonElement {
  return Array.from(root.querySelectorAll('button')).find(
    (button) => button.textContent === 'sharing.grant'
  )!;
}

async function mount(
  prompt: Parameters<typeof createSharingPanel>[0] = PROMPT
): Promise<HTMLElement> {
  const panel = createSharingPanel(prompt, vi.fn());
  document.body.append(panel);
  await flushMicrotasks();
  return panel;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('createSharingPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
    listSharesMock.mockResolvedValue({ prompt_id: 42, shares: [] });
  });

  it('renders the picker, permission select and grant button', async () => {
    const panel = await mount();
    expect(getInput(panel)).toBeInstanceOf(HTMLInputElement);
    expect(getSelect(panel)).toBeInstanceOf(HTMLSelectElement);
    expect(panel.hasAttribute('disabled')).toBe(false);
  });

  it('selecting a typeahead suggestion fills the picker and hides results', async () => {
    searchUsersMock.mockResolvedValue({ users: [{ id: 'u1', username: 'alice' }] });

    const panel = await mount(PROMPT);

    const input = getInput(panel);
    input.focus();
    input.value = 'al';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    // Debounced search: wait past the debounce window.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await flushMicrotasks();

    const option = panel.querySelector('[role="option"]') as HTMLLIElement;
    expect(option).toBeTruthy();
    expect(option.textContent).toBe('alice');

    option.dispatchEvent(new Event('mousedown', { bubbles: true }));

    expect(input.value).toBe('alice');
  });

  it('allows choosing the edit permission', async () => {
    const panel = await mount(PROMPT);

    const select = getSelect(panel);
    expect(select.value).toBe('read');
    select.value = 'edit';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(select.value).toBe('edit');
  });

  it('submits successfully and shows the new grant', async () => {
    grantShareMock.mockResolvedValue({
      prompt_id: 42,
      grantee: { id: 'u1', username: 'alice' },
      permission: 'read',
      granted_by: 'bob',
      created_at: '2026-08-04T12:00:00Z',
      updated_at: '2026-08-04T12:00:00Z',
    });

    const panel = await mount(PROMPT);

    const input = getInput(panel);
    input.value = 'alice';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    const submit = getSubmit(panel);
    submit.click();
    await flushMicrotasks();

    expect(grantShareMock).toHaveBeenCalledWith(42, 'alice', 'read');
    expect(panel.textContent).toContain('alice');
    expect(input.value).toBe('');
  });

  it('shows a generic error and keeps the panel open on failure (no user enumeration)', async () => {
    grantShareMock.mockRejectedValue(new Error('Bad Request'));

    const panel = await mount(PROMPT);

    const input = getInput(panel);
    input.value = 'nobody';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    const submit = getSubmit(panel);
    submit.click();
    await flushMicrotasks();

    expect(grantShareMock).toHaveBeenCalledWith(42, 'nobody', 'read');
    const errorEl = panel.querySelector('[role="alert"]');
    expect(errorEl?.textContent).toBe('sharing.grant_failed');
    expect(showNotificationMock).toHaveBeenCalledWith('sharing.grant_failed', 'error');
    expect(input.value).toBe('nobody');
  });

  it('does not submit when no identifier is entered', async () => {
    const panel = await mount(PROMPT);

    const submit = getSubmit(panel);
    submit.click();
    await flushMicrotasks();

    expect(grantShareMock).not.toHaveBeenCalled();
    const errorEl = panel.querySelector('[role="alert"]');
    expect(errorEl?.textContent).toBe('sharing.grant_failed');
  });

  it('loads and renders the current grants list on open', async () => {
    listSharesMock.mockResolvedValue({
      prompt_id: 42,
      shares: [
        {
          prompt_id: 42,
          grantee: { id: 'u1', username: 'alice' },
          permission: 'edit',
          granted_by: 'bob',
          created_at: '2026-08-04T12:00:00Z',
          updated_at: '2026-08-04T12:00:00Z',
        },
      ],
    });

    const panel = await mount(PROMPT);
    await flushMicrotasks();

    expect(listSharesMock).toHaveBeenCalledWith(42);
    expect(panel.textContent).toContain('alice');
    const revokeButton = Array.from(panel.querySelectorAll('button')).find(
      (b) => b.textContent === 'sharing.revoke'
    );
    expect(revokeButton).toBeTruthy();
  });

  it('shows the no-shares message when the grant list is empty', async () => {
    listSharesMock.mockResolvedValue({ prompt_id: 42, shares: [] });

    const panel = await mount(PROMPT);
    await flushMicrotasks();

    expect(panel.textContent).toContain('sharing.no_shares');
  });

  it('shows a load error when listShares fails', async () => {
    listSharesMock.mockRejectedValue(new Error('Forbidden'));

    const panel = await mount(PROMPT);
    expect(panel.textContent).toContain('messages.unknownError');
  });

  it('revoking a grant calls revokeShare and removes the row', async () => {
    listSharesMock.mockResolvedValue({
      prompt_id: 42,
      shares: [
        {
          prompt_id: 42,
          grantee: { id: 'u1', username: 'alice' },
          permission: 'read',
          granted_by: 'bob',
          created_at: '2026-08-04T12:00:00Z',
          updated_at: '2026-08-04T12:00:00Z',
        },
      ],
    });
    revokeShareMock.mockResolvedValue({ message: 'Share revoked' });

    const panel = await mount(PROMPT);
    await flushMicrotasks();

    const revokeButton = Array.from(panel.querySelectorAll('button')).find(
      (b) => b.textContent === 'sharing.revoke'
    ) as HTMLButtonElement;
    revokeButton.click();
    await flushMicrotasks();

    expect(revokeShareMock).toHaveBeenCalledWith(42, 'u1');
    expect(showNotificationMock).toHaveBeenCalledWith('sharing.revoked', 'success');
    expect(panel.textContent).not.toContain('alice');
  });

  it('shows a make-private button for a legacy_public prompt and un-grandfathers on confirm', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    unGrandfatherPromptMock.mockResolvedValue({ id: 42, legacy_public: false });

    const legacyPrompt = { ...PROMPT, legacy_public: true };
    const panel = await mount(legacyPrompt);
    await flushMicrotasks();

    const makePrivateButton = Array.from(panel.querySelectorAll('button')).find(
      (b) => b.textContent === 'sharing.make_private'
    ) as HTMLButtonElement;
    expect(makePrivateButton).toBeTruthy();

    makePrivateButton.click();
    await flushMicrotasks();

    expect(confirmSpy).toHaveBeenCalledWith('sharing.make_private_confirm');
    expect(unGrandfatherPromptMock).toHaveBeenCalledWith(42);
    expect(showNotificationMock).toHaveBeenCalledWith('sharing.make_private', 'success');
    expect(
      Array.from(panel.querySelectorAll('button')).some(
        (b) => b.textContent === 'sharing.make_private'
      )
    ).toBe(false);

    confirmSpy.mockRestore();
  });

  it('does not show a make-private button for a non-legacy_public prompt', async () => {
    const panel = await mount({ id: PROMPT.id, legacy_public: false });
    await flushMicrotasks();

    const makePrivateButton = Array.from(panel.querySelectorAll('button')).find(
      (b) => b.textContent === 'sharing.make_private'
    );
    expect(makePrivateButton).toBeFalsy();
  });

  it('cancels the make-private action when the confirm dialog is dismissed', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);

    const legacyPrompt = { ...PROMPT, legacy_public: true };
    const panel = await mount(legacyPrompt);
    await flushMicrotasks();

    const makePrivateButton = Array.from(panel.querySelectorAll('button')).find(
      (b) => b.textContent === 'sharing.make_private'
    ) as HTMLButtonElement;
    makePrivateButton.click();
    await flushMicrotasks();

    expect(unGrandfatherPromptMock).not.toHaveBeenCalled();

    confirmSpy.mockRestore();
  });
});
