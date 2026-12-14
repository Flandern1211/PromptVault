/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Profile "danger zone": delete the signed-in user's own account
 * (DELETE /api/auth/me, REQ-AUTH-009). Re-authenticates with the password,
 * plus a 2FA code when 2FA is enabled.
 */

import { reportError } from '@/telemetry';
import { t } from '@/utils/i18n';
import { apiDelete, APIRequestError, clearStoredTokens } from '@/utils/api';

function el<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function showError(message: string): void {
  const box = el<HTMLElement>('delete-account-error');
  if (!box) return;
  box.textContent = message;
  box.classList.remove('hidden');
}

function clearError(): void {
  const box = el<HTMLElement>('delete-account-error');
  if (!box) return;
  box.textContent = '';
  box.classList.add('hidden');
}

function messageForStatus(status: number): string {
  switch (status) {
    case 401:
      return t('auth.profile.deleteAccount.failed');
    case 409:
      return t('auth.profile.deleteAccount.lastAdmin');
    case 423:
      return t('auth.profile.deleteAccount.locked');
    default:
      return t('auth.profile.deleteAccount.error');
  }
}

export function initDeleteAccount(totpEnabled: boolean): void {
  const dialog = el<HTMLDialogElement>('delete-account-dialog');
  const openButton = el<HTMLButtonElement>('delete-account-open');
  const form = el<HTMLFormElement>('delete-account-form');
  const password = el<HTMLInputElement>('delete-account-password');
  const code = el<HTMLInputElement>('delete-account-code');
  const codeField = el<HTMLElement>('delete-account-code-field');
  const cancel = el<HTMLButtonElement>('delete-account-cancel');
  const confirm = el<HTMLButtonElement>('delete-account-confirm');
  if (!dialog || !openButton || !form || !password || !code || !codeField || !cancel || !confirm) {
    return;
  }

  codeField.classList.toggle('hidden', !totpEnabled);
  code.required = totpEnabled;

  const reset = (): void => {
    form.reset();
    clearError();
    confirm.disabled = false;
  };

  openButton.addEventListener('click', () => {
    reset();
    dialog.showModal();
    password.focus();
  });
  cancel.addEventListener('click', () => dialog.close());
  // The native dialog returns focus to the opener when closed.
  dialog.addEventListener('close', reset);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearError();
    if (!password.value || (totpEnabled && !code.value.trim())) {
      showError(t('auth.profile.deleteAccount.failed'));
      return;
    }
    confirm.disabled = true;
    try {
      await apiDelete<void>(
        '/api/auth/me',
        {
          password: password.value,
          ...(totpEnabled ? { code: code.value.trim() } : {}),
        },
        { skipAuthRefresh: true }
      );
      clearStoredTokens();
      window.location.assign('/auth/login');
    } catch (error) {
      confirm.disabled = false;
      if (error instanceof APIRequestError) {
        showError(messageForStatus(error.status));
      } else {
        reportError('profile', 'deleteAccount', error);
        showError(t('auth.profile.deleteAccount.error'));
      }
    }
  });
}
