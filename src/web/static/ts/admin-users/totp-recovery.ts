/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { APIRequestError } from '@/utils/api';
import { setTranslatedText, t } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import type { TranslationKey } from '@/types/i18n';
import { resetUserTotp } from './api';

const errorKeys: Partial<Record<number, TranslationKey>> = {
  401: 'admin.users.reset2fa.badCredentials',
  404: 'admin.users.reset2fa.accountMissing',
  423: 'admin.users.reset2fa.locked',
  429: 'admin.users.reset2fa.rateLimited',
};

export function initTotpRecovery(refreshUsers: () => Promise<void>): void {
  const dialog = document.querySelector<HTMLDialogElement>('#reset-2fa-dialog');
  const table = document.getElementById('users-table-body');
  if (!dialog || !table) return;

  const form = dialog.querySelector('form')!;
  const target = dialog.querySelector<HTMLElement>('#reset-2fa-target')!;
  const password = dialog.querySelector<HTMLInputElement>('#reset-2fa-password')!;
  const code = dialog.querySelector<HTMLInputElement>('#reset-2fa-code');
  const errorBox = dialog.querySelector<HTMLElement>('#reset-2fa-error')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('#reset-2fa-cancel')!;
  const confirm = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  let opener: HTMLButtonElement | null = null;

  table.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    opener = event.target.closest<HTMLButtonElement>('button[data-action="reset-2fa"]');
    if (!opener) return;
    setTranslatedText(target, 'admin.users.reset2fa.target', { username: opener.dataset.userName });
    dialog.showModal();
  });

  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => {
    if (confirm.disabled) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    form.reset();
    errorBox.textContent = '';
    opener?.focus();
    opener = null;
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const userId = opener?.dataset.userId;
    const openerId = opener?.id;
    if (!userId || confirm.disabled) return;

    cancel.disabled = confirm.disabled = true;
    form.setAttribute('aria-busy', 'true');
    errorBox.textContent = '';
    try {
      const result = await resetUserTotp(userId, {
        password: password.value,
        ...(code ? { code: code.value.trim() } : {}),
      });
      dialog.close();
      showNotification(
        t(
          result.notification_sent
            ? 'admin.users.reset2fa.success'
            : 'admin.users.reset2fa.notifyManually'
        ),
        'success'
      );
      await refreshUsers();
      if (openerId && document.activeElement === document.body) {
        (document.getElementById(openerId) ?? document.getElementById('search-input'))?.focus();
      }
    } catch (error) {
      const key = error instanceof APIRequestError ? errorKeys[error.status] : undefined;
      form.reset();
      password.focus();
      errorBox.textContent = t(key ?? 'admin.users.reset2fa.error');
    } finally {
      cancel.disabled = confirm.disabled = false;
      form.removeAttribute('aria-busy');
    }
  });
}
