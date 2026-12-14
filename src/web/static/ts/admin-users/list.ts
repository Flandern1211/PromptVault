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
  if (!dateString) return 'Never';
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

export function getStatusClass(user: AdminUser): string {
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    return 'locked';
  }
  return user.is_active ? 'active' : 'inactive';
}

export function getStatusText(user: AdminUser): string {
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    return 'Locked';
  }
  return user.is_active ? 'Active' : 'Inactive';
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
      '<tr><td colspan="7" class="px-6 py-4 text-center text-muted-ink dark:text-muted-ink">No users found</td></tr>';
    return;
  }

  // eslint-disable-next-line no-restricted-properties -- structurally escaped via html`` tagged template (utils/safe-html.ts)
  tableBody.innerHTML = users
    .map((user) => {
      const roleBadgeClass =
        user.role === 'admin'
          ? 'bg-danger-soft text-danger'
          : user.role === 'editor'
            ? 'bg-warning-soft text-warning'
            : 'bg-accent-soft text-accent';
      const statusClass = getStatusClass(user);
      const statusBadgeClass =
        statusClass === 'active'
          ? 'bg-success-soft text-success'
          : statusClass === 'locked'
            ? 'bg-danger-soft text-danger'
            : 'bg-raised text-ink';
      return html`
        <tr class="hover:bg-canvas dark:hover:bg-canvas">
          <td class="px-6 py-4 whitespace-nowrap text-sm font-medium text-ink dark:text-ink">
            ${user.username}
          </td>
          <td class="px-6 py-4 whitespace-nowrap text-sm text-ink-2 dark:text-ink">
            ${user.email}
          </td>
          <td class="px-6 py-4 whitespace-nowrap">
            <span
              class="inline-block px-3 py-1 rounded-full text-xs font-medium ${raw(roleBadgeClass)}"
              data-i18n="${getRoleTranslationKey(user.role) ?? ''}"
              >${getTranslatedRole(user.role)}</span
            >
          </td>
          <td class="px-6 py-4 whitespace-nowrap">
            <span
              class="inline-block px-3 py-1 rounded-full text-xs font-medium ${raw(
                statusBadgeClass
              )}"
              >${getStatusText(user)}</span
            >
          </td>
          <td class="px-6 py-4 whitespace-nowrap text-sm text-ink-2 dark:text-ink">
            ${formatDate(user.last_login)}
          </td>
          <td class="px-6 py-4 whitespace-nowrap text-sm text-ink-2 dark:text-ink">
            ${user.session_count || 0}
          </td>
          <td class="px-6 py-4 whitespace-nowrap text-sm">
            <div class="flex space-x-2">
              <button
                class="px-3 py-1 bg-accent-soft text-accent rounded hover:bg-accent-soft text-xs font-medium focus:outline-2 focus:outline-accent focus:outline-offset-1"
                data-action="view-user"
                data-user-id="${user.id}"
                aria-label="View user ${user.username}"
                data-i18n="actions.view"
              >
                View
              </button>
              <button
                class="px-3 py-1 bg-raised text-ink-2 rounded hover:bg-active text-xs font-medium focus:outline-2 focus:outline-muted-ink focus:outline-offset-1 dark:bg-canvas dark:text-ink dark:hover:bg-canvas"
                data-action="edit-user"
                data-user-id="${user.id}"
                aria-label="Edit user ${user.username}"
                data-i18n="actions.edit"
              >
                Edit
              </button>
              ${
                user.username === 'system'
                  ? ''
                  : `<button
                class="px-3 py-1 bg-danger-soft text-danger rounded hover:bg-danger-solid hover:text-white text-xs font-medium focus:outline-2 focus:outline-danger focus:outline-offset-1"
                data-action="delete-user"
                data-user-id="${user.id}"
                data-user-name="${user.username}"
                aria-label="Delete user ${user.username}"
                data-i18n="actions.delete"
              >
                Delete
              </button>`
              }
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
