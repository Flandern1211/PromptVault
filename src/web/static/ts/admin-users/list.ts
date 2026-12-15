/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { setTranslatedText, t } from '@/utils/i18n';
import type { TranslationKey } from '@/types/i18n';
import { html, raw } from '@/utils/safe-html';
import type { AdminUser, UsersResponse } from './types';

export function formatDate(dateString?: string | null): string {
  if (!dateString) return t('admin.users.neverSignedIn');
  const date = new Date(dateString);
  return `${date.toLocaleDateString()} ${date.toLocaleTimeString()}`;
}

const roleTranslations = new Map<string, TranslationKey>([
  ['viewer', 'admin.users.roleViewer'],
  ['editor', 'admin.users.roleEditor'],
  ['admin', 'admin.users.roleAdmin'],
  ['user', 'admin.users.roleUser'],
  ['system', 'admin.users.system'],
]);

export function getRoleTranslationKey(role: string): TranslationKey | undefined {
  return roleTranslations.get(role);
}

export function getTranslatedRole(role: string): string {
  const key = getRoleTranslationKey(role);
  return key ? t(key) : role;
}

export function getStatusClass(user: AdminUser): keyof typeof statusKeys {
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    return 'locked';
  }
  return user.is_active ? 'active' : 'inactive';
}

const statusKeys = {
  active: 'admin.users.statusActive',
  inactive: 'admin.users.statusInactive',
  locked: 'admin.users.statusLocked',
} as const;

export function getStatusText(user: AdminUser): string {
  return t(statusKeys[getStatusClass(user)]);
}

export function updateStats(data: UsersResponse): void {
  const totalUsersEl = document.getElementById('total-users');
  if (totalUsersEl) {
    totalUsersEl.textContent = String(data.total || 0);
  }

  let activeUsers = 0;
  let lockedUsers = 0;
  let adminUsers = 0;

  if (data.users) {
    data.users.forEach((user) => {
      if (user.is_active) activeUsers += 1;
      if (user.locked_until && new Date(user.locked_until) > new Date()) lockedUsers += 1;
      if (user.role === 'admin') adminUsers += 1;
    });
  }

  const activeUsersEl = document.getElementById('active-users');
  const lockedUsersEl = document.getElementById('locked-users');
  const adminUsersEl = document.getElementById('admin-users');

  if (activeUsersEl) activeUsersEl.textContent = String(activeUsers);
  if (lockedUsersEl) lockedUsersEl.textContent = String(lockedUsers);
  if (adminUsersEl) adminUsersEl.textContent = String(adminUsers);
}

export function updatePagination(currentPage: number, totalPages: number): void {
  const pageInfo = document.getElementById('page-info');
  const prevBtn = document.getElementById('prev-page') as HTMLButtonElement | null;
  const nextBtn = document.getElementById('next-page') as HTMLButtonElement | null;

  if (pageInfo) {
    setTranslatedText(pageInfo, 'admin.users.pageInfo', { page: currentPage, total: totalPages });
  }
  if (prevBtn) prevBtn.disabled = currentPage === 1;
  if (nextBtn) nextBtn.disabled = currentPage === totalPages;
}

export interface RenderUsersTableCallbacks {
  onView: (userId: string, trigger: HTMLElement) => void;
  onEdit: (userId: string, trigger: HTMLElement) => void;
  onDelete: (userId: string, username: string, trigger: HTMLElement) => void;
}

export function renderUsersTable(
  tableBody: HTMLElement,
  users: AdminUser[],
  callbacks: RenderUsersTableCallbacks
): void {
  if (users.length === 0) {
    // eslint-disable-next-line no-restricted-properties -- static markup, no interpolation
    tableBody.innerHTML =
      '<tr><td colspan="7" class="px-6 py-4 text-center text-gray-500 dark:text-gray-400">No users found</td></tr>';
    return;
  }

  const adminId = document.getElementById('reset-2fa-dialog')?.dataset.adminId;

  // eslint-disable-next-line no-restricted-properties -- structurally escaped via html`` tagged template (utils/safe-html.ts)
  tableBody.innerHTML = users
    .map((user) => {
      const roleBadgeClass =
        user.role === 'admin'
          ? 'bg-red-100 text-red-800'
          : user.role === 'editor'
            ? 'bg-amber-100 text-amber-800'
            : 'bg-blue-100 text-blue-800';
      const statusClass = getStatusClass(user);
      const statusBadgeClass =
        statusClass === 'active'
          ? 'bg-green-100 text-green-800'
          : statusClass === 'locked'
            ? 'bg-red-100 text-red-800'
            : 'bg-gray-100 text-gray-800';
      const deleteButton =
        user.username === 'system'
          ? ''
          : html`
              <button
                id="user-delete-${user.id}"
                class="min-h-11 px-3 py-1 bg-red-100 text-red-700 rounded hover:bg-red-200 text-xs font-medium focus:outline-2 focus:outline-red-500 focus:outline-offset-1"
                data-action="delete-user"
                data-user-id="${user.id}"
                data-user-name="${user.username}"
                aria-labelledby="user-delete-${user.id} user-name-${user.id}"
                data-i18n="actions.delete"
              >
                ${t('actions.delete')}
              </button>
            `;
      const resetButton =
        adminId && user.id !== adminId && user.username !== 'system'
          ? html`
              <button
                type="button"
                id="user-reset-2fa-${user.id}"
                class="min-h-11 px-3 py-1 bg-gray-100 text-gray-900 rounded hover:bg-gray-200 text-xs font-medium dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600"
                data-action="reset-2fa"
                data-user-id="${user.id}"
                data-user-name="${user.username}"
                aria-labelledby="user-reset-2fa-${user.id} user-name-${user.id}"
                aria-haspopup="dialog"
                data-i18n="admin.users.reset2fa.action"
              >
                ${t('admin.users.reset2fa.action')}
              </button>
            `
          : '';
      return html`
        <tr
          role="row"
          class="max-lg:grid max-lg:grid-cols-2 max-lg:gap-x-2 max-lg:gap-y-2 max-lg:p-3 hover:bg-gray-50 dark:hover:bg-gray-800"
        >
          <td
            id="user-name-${user.id}"
            role="cell"
            class="max-lg:col-span-2 min-w-0 [overflow-wrap:anywhere] lg:px-3 lg:py-3 text-sm font-medium text-gray-900 dark:text-gray-100"
          >
            ${user.username}
          </td>
          <td
            role="cell"
            class="max-lg:col-span-2 min-w-0 [overflow-wrap:anywhere] lg:px-3 lg:py-3 text-sm text-gray-700 dark:text-gray-300"
          >
            ${user.email}
          </td>
          <td role="cell" class="lg:px-3 lg:py-3">
            <span
              class="inline-block px-3 py-1 rounded-full text-xs font-medium ${raw(roleBadgeClass)}"
              data-i18n="${getRoleTranslationKey(user.role) ?? ''}"
              >${getTranslatedRole(user.role)}</span
            >
          </td>
          <td role="cell" class="lg:px-3 lg:py-3">
            <span
              class="inline-block px-3 py-1 rounded-full text-xs font-medium ${raw(
                statusBadgeClass
              )}"
              data-i18n="${statusKeys[statusClass]}"
              >${getStatusText(user)}</span
            >
          </td>
          <td role="cell" class="min-w-0 lg:px-3 lg:py-3 text-sm text-gray-700 dark:text-gray-300">
            <span
              class="block text-xs text-gray-600 lg:hidden dark:text-gray-300"
              data-i18n="admin.users.lastLogin"
              >${t('admin.users.lastLogin')}</span
            >
            <span data-i18n="${user.last_login ? '' : 'admin.users.neverSignedIn'}"
              >${formatDate(user.last_login)}</span
            >
          </td>
          <td role="cell" class="min-w-0 lg:px-3 lg:py-3 text-sm text-gray-700 dark:text-gray-300">
            <span
              class="block text-xs text-gray-600 lg:hidden dark:text-gray-300"
              data-i18n="admin.users.sessions"
              >${t('admin.users.sessions')}</span
            >
            ${user.session_count || 0}
          </td>
          <td role="cell" class="max-lg:col-span-2 lg:px-3 lg:py-3 text-sm">
            <div class="flex flex-wrap gap-2">
              <button
                class="min-h-11 px-3 py-1 bg-gray-200 text-gray-900 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600 rounded text-xs font-medium focus:outline-2 focus:outline-blue-500 focus:outline-offset-1"
                id="user-view-${user.id}"
                data-action="view-user"
                data-user-id="${user.id}"
                aria-labelledby="user-view-${user.id} user-name-${user.id}"
                data-i18n="actions.view"
              >
                ${t('actions.view')}
              </button>
              <button
                class="min-h-11 px-3 py-1 bg-gray-100 text-gray-700 rounded hover:bg-gray-200 text-xs font-medium focus:outline-2 focus:outline-gray-500 focus:outline-offset-1 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600"
                id="user-edit-${user.id}"
                data-action="edit-user"
                data-user-id="${user.id}"
                aria-labelledby="user-edit-${user.id} user-name-${user.id}"
                data-i18n="actions.edit"
              >
                ${t('actions.edit')}
              </button>
              ${raw(resetButton)} ${raw(deleteButton)}
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  tableBody
    .querySelectorAll<HTMLButtonElement>('button[data-action="view-user"]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const userId = btn.getAttribute('data-user-id');
        if (userId) {
          callbacks.onView(userId, btn);
        }
      });
    });

  tableBody
    .querySelectorAll<HTMLButtonElement>('button[data-action="edit-user"]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const userId = btn.getAttribute('data-user-id');
        if (userId) {
          callbacks.onEdit(userId, btn);
        }
      });
    });

  tableBody
    .querySelectorAll<HTMLButtonElement>('button[data-action="delete-user"]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const userId = btn.getAttribute('data-user-id');
        const username = btn.getAttribute('data-user-name');
        if (userId && username) {
          callbacks.onDelete(userId, username, btn);
        }
      });
    });
}
