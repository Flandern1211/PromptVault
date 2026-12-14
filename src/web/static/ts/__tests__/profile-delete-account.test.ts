import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/i18n', () => ({ t: vi.fn((key: string) => key) }));
vi.mock('@/telemetry', () => ({ reportError: vi.fn() }));
vi.mock('@/utils/api', async () => {
  const actual = await vi.importActual<typeof import('@/utils/api')>('@/utils/api');
  return { ...actual, apiDelete: vi.fn(), clearStoredTokens: vi.fn() };
});

import { apiDelete, APIRequestError, clearStoredTokens } from '@/utils/api';
import { initDeleteAccount } from '../profile-delete-account';

const mockedDelete = vi.mocked(apiDelete);

function mount(): void {
  document.body.innerHTML = `
    <button id="delete-account-open"></button>
    <dialog id="delete-account-dialog">
      <form id="delete-account-form">
        <input id="delete-account-password" />
        <div id="delete-account-code-field" class="hidden"><input id="delete-account-code" /></div>
        <p id="delete-account-error" class="hidden"></p>
        <button type="button" id="delete-account-cancel"></button>
        <button type="submit" id="delete-account-confirm"></button>
      </form>
    </dialog>`;
  const dialog = document.getElementById('delete-account-dialog') as HTMLDialogElement;
  dialog.showModal = vi.fn();
  dialog.close = vi.fn();
}

function submit(password: string, code = ''): Promise<void> {
  (document.getElementById('delete-account-password') as HTMLInputElement).value = password;
  (document.getElementById('delete-account-code') as HTMLInputElement).value = code;
  document
    .getElementById('delete-account-form')!
    .dispatchEvent(new Event('submit', { cancelable: true }));
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const errorText = (): string => document.getElementById('delete-account-error')!.textContent ?? '';

describe('initDeleteAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { assign: vi.fn() },
    });
    mount();
  });

  it('opens the modal dialog', () => {
    initDeleteAccount(false);
    document.getElementById('delete-account-open')!.click();
    expect(
      (document.getElementById('delete-account-dialog') as HTMLDialogElement).showModal
    ).toHaveBeenCalled();
  });

  it('shows the code field only when 2FA is enabled', () => {
    initDeleteAccount(true);
    expect(document.getElementById('delete-account-code-field')!.classList.contains('hidden')).toBe(
      false
    );
  });

  it('sends the password and clears tokens on success', async () => {
    mockedDelete.mockResolvedValue(undefined);
    initDeleteAccount(false);
    await submit('pw');
    expect(mockedDelete).toHaveBeenCalledWith(
      '/api/auth/me',
      { password: 'pw' },
      { skipAuthRefresh: true }
    );
    expect(clearStoredTokens).toHaveBeenCalled();
    expect(window.location.assign).toHaveBeenCalledWith('/auth/login');
  });

  it('sends the code when 2FA is enabled and requires it', async () => {
    mockedDelete.mockResolvedValue(undefined);
    initDeleteAccount(true);
    await submit('pw', '');
    expect(mockedDelete).not.toHaveBeenCalled();
    await submit('pw', '123456');
    expect(mockedDelete).toHaveBeenCalledWith(
      '/api/auth/me',
      { password: 'pw', code: '123456' },
      { skipAuthRefresh: true }
    );
  });

  it.each([
    [401, 'auth.profile.deleteAccount.failed'],
    [409, 'auth.profile.deleteAccount.lastAdmin'],
    [423, 'auth.profile.deleteAccount.locked'],
    [500, 'auth.profile.deleteAccount.error'],
  ])('maps HTTP %i to its message', async (status, key) => {
    mockedDelete.mockRejectedValue(new APIRequestError(status, { detail: 'x' }));
    initDeleteAccount(false);
    await submit('pw');
    expect(errorText()).toBe(key);
    expect(clearStoredTokens).not.toHaveBeenCalled();
  });
});
