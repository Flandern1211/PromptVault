/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Admin session management logic
 */

import '../css/tailwind-globals.css';
import { reportError } from '@/telemetry';
import { initI18n, updateStaticTranslations, t } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import { apiGet, apiDelete, APIRequestError } from '@/utils/api';
import { createTypeahead } from '@/utils/typeahead';
import { announceToScreenReader } from '@/utils/focus-management';
import { initSecondaryNav } from '@/utils/secondary-nav';
import { debounce } from '@/utils/debounce';
import { html, raw } from '@/utils/safe-html';

const API_BASE = '/api/admin';
const HIDDEN_CLASS = 'hidden';

interface AdminUser {
  id: string;
  username: string;
}

interface SessionItem {
  id: string;
  userId?: string;
  username?: string;
  ip_address?: string | null;
  user_agent?: string | null;
  created_at?: string | null;
  last_used_at?: string | null;
  expires_at?: string | null;
  is_revoked?: boolean;
  is_current?: boolean;
}

let allSessions: SessionItem[] = [];
let currentFilters = {
  search: '',
  user: 'all',
};
let currentSession: { userId: string; sessionId: string; username: string } | null = null;

// Focus management for modals
let sessionDetailModalTrigger: HTMLElement | null = null;
let confirmRevokeModalTrigger: HTMLElement | null = null;

function formatDate(dateString?: string | null): string {
  if (!dateString) return 'Never';
  const date = new Date(dateString);
  return `${date.toLocaleDateString()} ${date.toLocaleTimeString()}`;
}

function showModal(modalId: string): void {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.classList.remove(HIDDEN_CLASS);
    // Move focus to first focusable element in modal
    const firstFocusable = modal.querySelector('h2, button, input, [tabindex="0"]') as HTMLElement;
    if (firstFocusable) {
      firstFocusable.focus();
    }
  }
}

function hideModal(modalId: string): void {
  const modal = document.getElementById(modalId);
  if (modal) modal.classList.add(HIDDEN_CLASS);
  // Return focus to trigger element
  if (modalId === 'session-detail-modal' && sessionDetailModalTrigger) {
    sessionDetailModalTrigger.focus();
  } else if (modalId === 'confirm-revoke-modal' && confirmRevokeModalTrigger) {
    confirmRevokeModalTrigger.focus();
  }
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.substring(0, maxLength)}...`;
}

function updateStats(): void {
  const totalSessionsEl = document.getElementById('total-sessions');
  const activeSessionsEl = document.getElementById('active-sessions');
  const uniqueUsersEl = document.getElementById('unique-users');

  const nonRevokedSessions = allSessions.filter((session) => !session.is_revoked).length;
  if (totalSessionsEl) totalSessionsEl.textContent = String(nonRevokedSessions);

  const now = new Date();
  const activeSessions = allSessions.filter((session) => {
    const expiresAt = session.expires_at ? new Date(session.expires_at) : null;
    return !session.is_revoked && expiresAt !== null && expiresAt > now;
  }).length;
  if (activeSessionsEl) activeSessionsEl.textContent = String(activeSessions);

  const usersWithActiveSessions = new Set(
    allSessions.filter((session) => !session.is_revoked).map((session) => session.username)
  );
  if (uniqueUsersEl) uniqueUsersEl.textContent = String(usersWithActiveSessions.size);
}

function populateUserFilter(users: AdminUser[]): void {
  const userFilter = document.getElementById('user-filter') as HTMLSelectElement | null;
  if (!userFilter) return;

  const currentValue = userFilter.value;
  // eslint-disable-next-line no-restricted-properties -- static markup, no interpolation
  userFilter.innerHTML =
    '<option value="all" data-i18n="admin.sessions.allUsers">All Users</option>';

  users.forEach((user) => {
    const option = document.createElement('option');
    option.value = user.id;
    option.textContent = user.username;
    option.dataset.username = user.username;
    userFilter.appendChild(option);
  });

  if (currentValue !== 'all') {
    userFilter.value = currentValue;
  }
}

function displaySessions(): void {
  const tableBody = document.getElementById('sessions-table-body');
  if (!tableBody) return;

  let filteredSessions = allSessions.filter((session) => !session.is_revoked);

  if (currentFilters.search) {
    const searchLower = currentFilters.search.toLowerCase();
    filteredSessions = filteredSessions.filter(
      (session) =>
        (session.username && session.username.toLowerCase().includes(searchLower)) ||
        (session.ip_address && session.ip_address.includes(searchLower)) ||
        (session.user_agent && session.user_agent.toLowerCase().includes(searchLower))
    );
  }

  if (currentFilters.user !== 'all') {
    filteredSessions = filteredSessions.filter((session) => session.userId === currentFilters.user);
  }

  if (filteredSessions.length === 0) {
    // eslint-disable-next-line no-restricted-properties -- static markup, no interpolation
    tableBody.innerHTML =
      '<tr><td colspan="7" class="px-6 py-4 text-center text-muted-ink dark:text-muted-ink">No active sessions found</td></tr>';
    return;
  }

  // eslint-disable-next-line no-restricted-properties -- structurally escaped via html`` tagged template (utils/safe-html.ts)
  tableBody.innerHTML = filteredSessions
    .map((session) => {
      const username = session.username || 'Unknown';
      const userAgent = session.user_agent || 'Unknown';
      const ipAddress = session.ip_address || 'Unknown';
      const userId = session.userId || '';
      const sessionId = session.id;
      const rowClass = session.is_current
        ? 'bg-accent-soft hover:bg-accent-soft dark:bg-canvas dark:hover:bg-canvas'
        : 'hover:bg-canvas dark:hover:bg-canvas';
      const textClass = session.is_current ? 'font-semibold' : '';
      const currentBadge = session.is_current
        ? html`<span class="ml-2 px-2 py-1 bg-accent-solid text-white text-xs rounded font-medium"
            >${t('admin.sessions.currentBadge')}</span
          >`
        : '';

      return html`
        <tr class="${raw(rowClass)}">
          <td
            class="px-6 py-4 whitespace-nowrap text-sm font-medium text-ink ${raw(
              textClass
            )} dark:text-ink"
          >
            ${username} ${raw(currentBadge)}
          </td>
          <td
            class="px-6 py-4 whitespace-nowrap text-sm text-ink-2 ${raw(textClass)} dark:text-ink"
          >
            ${ipAddress}
          </td>
          <td
            class="px-6 py-4 text-sm text-ink-2 max-w-xs truncate ${raw(textClass)} dark:text-ink"
            title="${userAgent}"
          >
            ${truncateText(userAgent, 50)}
          </td>
          <td
            class="px-6 py-4 whitespace-nowrap text-sm text-ink-2 ${raw(textClass)} dark:text-ink"
          >
            ${formatDate(session.created_at)}
          </td>
          <td
            class="px-6 py-4 whitespace-nowrap text-sm text-ink-2 ${raw(textClass)} dark:text-ink"
          >
            ${formatDate(session.last_used_at)}
          </td>
          <td
            class="px-6 py-4 whitespace-nowrap text-sm text-ink-2 ${raw(textClass)} dark:text-ink"
          >
            ${formatDate(session.expires_at)}
          </td>
          <td class="px-6 py-4 whitespace-nowrap text-sm">
            <button
              class="px-3 py-1 bg-danger-soft text-danger rounded hover:bg-danger-solid hover:text-white text-xs font-medium focus:outline-2 focus:outline-danger focus:outline-offset-1"
              data-revoke-user-id="${userId}"
              data-revoke-session-id="${sessionId}"
              data-revoke-username="${username}"
              data-i18n="actions.revoke"
            >
              Revoke
            </button>
          </td>
        </tr>
      `;
    })
    .join('');

  tableBody.querySelectorAll<HTMLButtonElement>('[data-revoke-session-id]').forEach((button) => {
    button.addEventListener('click', () => {
      const revokeUserId = button.dataset.revokeUserId ?? '';
      const revokeSessionId = button.dataset.revokeSessionId ?? '';
      const revokeUsername = button.dataset.revokeUsername ?? '';
      (
        window as Window & {
          showRevokeConfirmation?: (userId: string, sessionId: string, username: string) => void;
        }
      ).showRevokeConfirmation?.(revokeUserId, revokeSessionId, revokeUsername);
    });
  });

  updateStaticTranslations();
  initializeSessionsTableFirstCharNavigation();
}

let sessionsTableKeyboardNavInitialized = false;

function announceKeyboardNavigation(message: string): void {
  const announcer = document.getElementById('keyboard-navigation-announcer');
  if (!announcer) {
    return;
  }
  announcer.textContent = '';
  requestAnimationFrame(() => {
    announcer.textContent = message;
  });
}

function isTextEditingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable
  );
}

function initializeSessionsTableFirstCharNavigation(): void {
  if (sessionsTableKeyboardNavInitialized) {
    return;
  }
  sessionsTableKeyboardNavInitialized = true;

  const typeahead = createTypeahead();

  const body = document.getElementById('sessions-table-body');
  if (!body) {
    return;
  }

  body.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (isTextEditingTarget(event.target)) {
      return;
    }
    if ((event as KeyboardEvent).isComposing || event.key === 'Process') {
      return;
    }
    if (event.key.length !== 1) {
      return;
    }

    const rows = Array.from(body.querySelectorAll<HTMLTableRowElement>('tr'));
    if (rows.length === 0) {
      return;
    }

    const target = event.target as HTMLElement | null;
    const currentRow = target?.closest('tr');
    const currentIndex = currentRow ? rows.indexOf(currentRow) : -1;

    const query = typeahead.pushKey(event.key);
    if (!query) {
      return;
    }

    for (let offset = 1; offset <= rows.length; offset++) {
      const index = (currentIndex + offset + rows.length) % rows.length;
      const row = rows[index];
      if (!row) continue;
      const usernameCell = row.querySelector('td');
      const username = usernameCell?.textContent?.trim() ?? '';
      if (!username.toLocaleLowerCase().startsWith(query)) {
        continue;
      }

      const revokeButton = row.querySelector<HTMLButtonElement>(
        'button[data-i18n="actions.revoke"]'
      );
      if (!revokeButton) {
        return;
      }

      event.preventDefault();
      revokeButton.focus();
      announceKeyboardNavigation(t('accessibility.navigateTo', { item: username }));
      return;
    }
  });

  body.addEventListener('compositionend', (event) => {
    const composed = (event as CompositionEvent).data ?? '';
    const query = typeahead.pushText(composed);
    if (!query) {
      return;
    }

    const rows = Array.from(body.querySelectorAll<HTMLTableRowElement>('tr'));
    if (rows.length === 0) {
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const currentRow = active?.closest?.('tr') as HTMLTableRowElement | null;
    const currentIndex = currentRow ? rows.indexOf(currentRow) : -1;

    for (let offset = 1; offset <= rows.length; offset++) {
      const index = (currentIndex + offset + rows.length) % rows.length;
      const row = rows[index];
      if (!row) continue;
      const usernameCell = row.querySelector('td');
      const username = usernameCell?.textContent?.trim() ?? '';
      if (!username.toLocaleLowerCase().startsWith(query)) {
        continue;
      }
      const revokeButton = row.querySelector<HTMLButtonElement>(
        'button[data-i18n="actions.revoke"]'
      );
      if (!revokeButton) return;
      revokeButton.focus();
      announceKeyboardNavigation(t('accessibility.navigateTo', { item: username }));
      return;
    }
  });
}

async function loadAllSessions(): Promise<void> {
  const tableBody = document.getElementById('sessions-table-body');
  if (tableBody) {
    // eslint-disable-next-line no-restricted-properties -- static markup, no interpolation
    tableBody.innerHTML =
      '<tr><td colspan="7" class="px-6 py-4 text-center text-muted-ink dark:text-muted-ink"><div>Loading...</div></td></tr>';
  }

  try {
    const usersData = await apiGet<{ users?: AdminUser[] }>(`${API_BASE}/users?limit=1000`);
    const users = usersData.users || [];

    populateUserFilter(users);

    allSessions = [];
    for (const user of users) {
      try {
        const sessionsData = await apiGet<{ sessions?: SessionItem[] }>(
          `${API_BASE}/users/${user.id}/sessions`
        );
        const sessions = sessionsData.sessions || [];
        sessions.forEach((session) => {
          session.username = user.username;
          session.userId = user.id;
          allSessions.push(session);
        });
      } catch (error) {
        reportError('admin-sessions', 'loadUserSessions', error, { userId: user.id });
      }
    }

    updateStats();
    displaySessions();
  } catch (error) {
    reportError('admin-sessions', 'loadAllSessions', error);
    if (tableBody) {
      // eslint-disable-next-line no-restricted-properties -- static markup, no interpolation
      tableBody.innerHTML =
        '<tr><td colspan="7" class="px-6 py-4 text-center text-danger">Error loading sessions</td></tr>';
    }
  }
}

async function revokeSession(userId: string, sessionId: string, username: string): Promise<void> {
  try {
    await apiDelete(`${API_BASE}/users/${userId}/sessions/${sessionId}`);
    showNotification(`Session for ${username} revoked successfully`, 'success');
    hideModal('confirm-revoke-modal');
    await loadAllSessions();
    // Announce to screen reader that session was revoked
    announceToScreenReader(
      `Session for ${username} has been revoked. Focus returned to revoke button.`,
      'polite'
    );
  } catch (error) {
    if (error instanceof APIRequestError) {
      showNotification(error.message || 'Failed to revoke session', 'error');
    } else {
      reportError('admin-sessions', 'revokeSession', error, { userId, sessionId });
      showNotification('Failed to revoke session', 'error');
    }
  }
}

function setupFilters(): void {
  const searchInput = document.getElementById('search-input') as HTMLInputElement | null;
  const userFilter = document.getElementById('user-filter') as HTMLSelectElement | null;

  if (searchInput) {
    const debouncedSearch = debounce((target: HTMLInputElement) => {
      currentFilters.search = target.value;
      displaySessions();
    }, 500);
    searchInput.addEventListener('input', (event) => {
      debouncedSearch(event.target as HTMLInputElement);
    });
  }

  if (userFilter) {
    userFilter.addEventListener('change', (event) => {
      const target = event.target as HTMLSelectElement;
      currentFilters.user = target.value;
      displaySessions();
    });
  }
}

async function revokeAllSessions(): Promise<void> {
  const userFilter = document.getElementById('user-filter') as HTMLSelectElement | null;
  if (!userFilter) return;

  const selectedUserId = userFilter.value;

  // If a specific user is selected, revoke all their sessions
  if (selectedUserId && selectedUserId !== 'all') {
    const selectedOption =
      userFilter.selectedOptions[0] ||
      (userFilter.selectedIndex >= 0 ? userFilter.options[userFilter.selectedIndex] : null);
    const selectedUserText = selectedOption?.text ?? '';
    if (
      !window.confirm(t('admin.sessions.confirmRevokeAllForUser', { username: selectedUserText }))
    ) {
      return;
    }

    try {
      const data = await apiDelete<{ revoked_count?: number }>(
        `${API_BASE}/users/${selectedUserId}/sessions`
      );
      showNotification(
        `${data.revoked_count || 0} session(s) revoked for ${selectedUserText}`,
        'success'
      );
      await loadAllSessions();
    } catch (error) {
      if (error instanceof APIRequestError) {
        showNotification(error.message || 'Failed to revoke sessions', 'error');
      } else {
        reportError('admin-sessions', 'revokeAll', error, { userId: selectedUserId });
        showNotification('Failed to revoke sessions', 'error');
      }
    }
  } else {
    // If no specific user is selected, revoke all sessions for all users
    if (!window.confirm(t('admin.sessions.confirmRevokeAllForAllUsers'))) {
      return;
    }

    try {
      const data = await apiDelete<{ revoked_count?: number }>(`${API_BASE}/sessions`);
      showNotification(`${data.revoked_count || 0} session(s) revoked for all users`, 'success');
      await loadAllSessions();
    } catch (error) {
      if (error instanceof APIRequestError) {
        showNotification(error.message || 'Failed to revoke sessions', 'error');
      } else {
        reportError('admin-sessions', 'revokeAll', error);
        showNotification('Failed to revoke sessions', 'error');
      }
    }
  }
}

function setupConfirmRevokeModal(): void {
  const confirmBtn = document.getElementById('confirm-revoke-btn');
  if (confirmBtn) {
    confirmBtn.addEventListener('click', () => {
      if (!currentSession) return;
      void revokeSession(currentSession.userId, currentSession.sessionId, currentSession.username);
    });
  }

  const cancelBtn = document.getElementById('cancel-revoke-btn');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      hideModal('confirm-revoke-modal');
      currentSession = null;
    });
  }
}

function initializeAdminSessionsPage(): void {
  updateStaticTranslations();

  initSecondaryNav({ component: 'admin-sessions', requireAuth: true });

  const refreshBtn = document.getElementById('refresh-sessions-btn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      void loadAllSessions();
    });
  }

  const revokeAllBtn = document.getElementById('revoke-all-sessions-btn');
  if (revokeAllBtn) {
    revokeAllBtn.addEventListener('click', () => {
      void revokeAllSessions();
    });
  }

  setupFilters();
  setupConfirmRevokeModal();
  void loadAllSessions();
}

(
  window as Window & {
    showRevokeConfirmation?: (userId: string, sessionId: string, username: string) => void;
    closeSessionDetailModal?: () => void;
    closeConfirmRevokeModal?: () => void;
  }
).showRevokeConfirmation = (userId: string, sessionId: string, username: string) => {
  currentSession = { userId, sessionId, username };
  // Store trigger element for focus return
  confirmRevokeModalTrigger = (event as unknown as { target: HTMLElement }).target || null;
  showModal('confirm-revoke-modal');
};

(
  window as Window & {
    showRevokeConfirmation?: (userId: string, sessionId: string, username: string) => void;
    closeSessionDetailModal?: () => void;
    closeConfirmRevokeModal?: () => void;
  }
).closeSessionDetailModal = () => hideModal('session-detail-modal');

(
  window as Window & {
    showRevokeConfirmation?: (userId: string, sessionId: string, username: string) => void;
    closeSessionDetailModal?: () => void;
    closeConfirmRevokeModal?: () => void;
  }
).closeConfirmRevokeModal = () => hideModal('confirm-revoke-modal');

initI18n(() => {
  try {
    initializeAdminSessionsPage();
  } catch (error) {
    reportError('admin-sessions', 'initialize', error);
  }
});
