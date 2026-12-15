/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { PromptResponse, ShareResponse, UserSuggestion } from '@/types';
import { createSelectInput } from './form';
import { createButton } from './button';
import { grantShare, listShares, revokeShare, searchUsers, unGrandfatherPrompt } from '@/utils/api';
import { debounce } from '@/utils/debounce';
import { setTranslatedText, t } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';

const SEARCH_DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;

type SharingChanges = Partial<Pick<PromptResponse, 'legacy_public' | 'share_count'>>;

export function createSharingPanel(
  prompt: Pick<PromptResponse, 'id' | 'legacy_public'>,
  onChange: (changes: SharingChanges) => void
): HTMLElement {
  let selectedUser: UserSuggestion | null = null;

  const body = document.createElement('fieldset');
  body.disabled = true;
  body.className = 'flex flex-col gap-4';

  // --- Current grants list (US3) ----------------------------------------
  const grantsSection = document.createElement('div');
  const grantsHeading = document.createElement('h3');
  grantsHeading.className = 'font-medium text-gray-900 text-sm mb-1 dark:text-gray-100';
  grantsHeading.textContent = t('sharing.people');
  const grantsList = document.createElement('ul');
  grantsList.className = 'flex flex-col gap-1 mb-2';
  grantsSection.append(grantsHeading, grantsList);

  let shares: ShareResponse[] = [];
  const permissionOptions = [
    { label: t('sharing.permission.read'), value: 'read' },
    { label: t('sharing.permission.edit'), value: 'edit' },
  ];

  function renderGrants(): void {
    grantsList.replaceChildren();
    for (const share of shares) {
      const row = document.createElement('li');
      row.className =
        'flex flex-wrap items-center gap-2 rounded bg-gray-50 px-2 py-1 text-sm dark:bg-gray-900';
      const label = document.createElement('span');
      label.className = 'mr-auto break-all';
      label.textContent = share.grantee.username;
      const permission = createSelectInput(permissionOptions, {
        options: permissionOptions,
        value: share.permission,
        className: '!w-auto',
      });
      permission.setAttribute(
        'aria-label',
        t('sharing.person_permission', {
          name: share.grantee.username,
          interpolation: { escapeValue: false },
        })
      );
      permission.addEventListener('change', () => {
        const next = permission.value === 'edit' ? 'edit' : 'read';
        void mutate(
          async () => {
            const updated = await grantShare(prompt.id, share.grantee.username, next);
            updateShares(
              shares.map((entry) => (entry.grantee.id === updated.grantee.id ? updated : entry))
            );
          },
          () => {
            permission.value = share.permission;
          }
        );
      });
      const revokeButton = createButton(t('sharing.revoke'), {
        variant: 'secondary',
        onClick: () =>
          void mutate(async () => {
            await revokeShare(prompt.id, share.grantee.id);
            updateShares(shares.filter((entry) => entry.grantee.id !== share.grantee.id));
            showNotification(t('sharing.revoked'), 'success');
          }),
      });
      row.append(label, permission, revokeButton);
      grantsList.append(row);
    }
    if (!shares.length) {
      const empty = document.createElement('li');
      empty.className = 'text-sm text-gray-500 dark:text-gray-300';
      empty.textContent = t('sharing.no_shares');
      grantsList.append(empty);
    }
  }

  function updateShares(next: ShareResponse[]): void {
    shares = next;
    renderGrants();
    onChange({ share_count: shares.length });
  }

  async function loadGrants(): Promise<void> {
    try {
      const response = await listShares(prompt.id);
      if (!body.isConnected) return;
      updateShares(response.shares);
      body.disabled = false;
    } catch {
      const failure = document.createElement('li');
      failure.textContent = t('messages.unknownError');
      grantsList.replaceChildren(failure);
    }
  }

  // --- Make private (un-grandfather, US3) --------------------------------
  if (prompt.legacy_public) {
    const makePrivateButton = createButton(t('sharing.make_private'), {
      variant: 'secondary',
      onClick: () => {
        if (!window.confirm(t('sharing.make_private_confirm'))) {
          return;
        }
        void mutate(async () => {
          await unGrandfatherPrompt(prompt.id);
          makePrivateButton.remove();
          onChange({ legacy_public: false });
          showNotification(t('sharing.make_private'), 'success');
        });
      },
    });
    makePrivateButton.classList.add('self-start');
    body.appendChild(makePrivateButton);
  }

  // --- User picker -----------------------------------------------------
  const pickerWrapper = document.createElement('div');
  pickerWrapper.className = 'relative';

  const pickerLabel = document.createElement('label');
  pickerLabel.className = 'block font-medium text-gray-900 text-sm mb-1 dark:text-gray-100';
  pickerLabel.textContent = t('sharing.picker_placeholder');
  const pickerInputId = 'sharing-user-input';
  pickerLabel.htmlFor = pickerInputId;

  const pickerInput = document.createElement('input');
  pickerInput.type = 'text';
  pickerInput.id = pickerInputId;
  pickerInput.placeholder = t('sharing.picker_placeholder');
  pickerInput.autocomplete = 'off';
  pickerInput.className =
    'w-full px-3 py-2 rounded-md bg-gray-100 border-2 border-gray-100 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all duration-200 dark:bg-gray-800 dark:border-gray-500 dark:focus:bg-gray-900';
  pickerInput.setAttribute('role', 'combobox');
  pickerInput.setAttribute('aria-expanded', 'false');
  pickerInput.setAttribute('aria-autocomplete', 'list');

  const resultsList = document.createElement('ul');
  const resultsListId = 'sharing-user-results';
  resultsList.id = resultsListId;
  resultsList.className =
    'absolute z-10 mt-1 w-full max-h-48 overflow-y-auto rounded-md border border-gray-200 bg-white shadow-lg hidden dark:bg-gray-800 dark:border-gray-600';
  resultsList.setAttribute('role', 'listbox');
  pickerInput.setAttribute('aria-controls', resultsListId);

  const selectedHint = document.createElement('p');
  selectedHint.className = 'text-sm text-gray-500 mt-1 hidden dark:text-gray-300';

  const searchHint = document.createElement('p');
  searchHint.id = 'sharing-search-hint';
  searchHint.className = 'mt-1 text-sm text-gray-600 dark:text-gray-300';
  setTranslatedText(searchHint, 'sharing.picker_minimum', { count: MIN_QUERY_LENGTH });
  pickerInput.setAttribute('aria-describedby', searchHint.id);

  pickerWrapper.append(pickerLabel, pickerInput, resultsList, searchHint, selectedHint);

  function clearSelection(): void {
    selectedUser = null;
    selectedHint.textContent = '';
    selectedHint.classList.add('hidden');
  }

  function selectUser(user: UserSuggestion): void {
    selectedUser = user;
    pickerInput.value = user.username;
    selectedHint.textContent = user.username;
    selectedHint.classList.remove('hidden');
    hideResults();
  }

  function hideResults(): void {
    resultsList.classList.add('hidden');
    // eslint-disable-next-line no-restricted-properties -- static markup, no interpolation
    resultsList.innerHTML = '';
    pickerInput.setAttribute('aria-expanded', 'false');
  }

  function renderResults(users: UserSuggestion[]): void {
    // eslint-disable-next-line no-restricted-properties -- static markup, no interpolation
    resultsList.innerHTML = '';

    if (users.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'px-3 py-2 text-sm text-gray-500 dark:text-gray-300';
      empty.textContent = t('sharing.picker_no_results');
      resultsList.appendChild(empty);
      resultsList.classList.remove('hidden');
      pickerInput.setAttribute('aria-expanded', 'true');
      return;
    }

    users.forEach((user) => {
      const item = document.createElement('li');
      item.className = 'px-3 py-2 text-sm cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700';
      item.setAttribute('role', 'option');
      item.textContent = user.username;
      item.tabIndex = 0;
      item.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          pickerInput.focus();
          selectUser(user);
        }
      });

      const choose = (event: Event) => {
        event.preventDefault();
        selectUser(user);
      };
      if ('PointerEvent' in window) {
        item.addEventListener('pointerdown', choose);
      } else {
        item.addEventListener('mousedown', choose);
      }

      resultsList.appendChild(item);
    });

    resultsList.classList.remove('hidden');
    pickerInput.setAttribute('aria-expanded', 'true');
  }

  const runSearch = debounce((query: string) => {
    if (query.length < MIN_QUERY_LENGTH) {
      hideResults();
      return;
    }
    searchUsers(query)
      .then((response) => {
        // Stale-response guard: only render if the input still matches.
        if (
          !selectedUser &&
          pickerWrapper.contains(document.activeElement) &&
          pickerInput.value.trim() === query
        ) {
          renderResults(response.users);
        }
      })
      .catch(() => {
        hideResults();
      });
  }, SEARCH_DEBOUNCE_MS);

  pickerInput.addEventListener('input', () => {
    clearSelection();
    const query = pickerInput.value.trim();
    if (query.length < MIN_QUERY_LENGTH) {
      hideResults();
      return;
    }
    runSearch(query);
  });

  pickerWrapper.addEventListener('focusout', (event) => {
    if (!pickerWrapper.contains(event.relatedTarget as Node | null)) hideResults();
  });

  // --- Permission select -------------------------------------------------
  const permissionLabel = document.createElement('label');
  permissionLabel.className = 'block font-medium text-gray-900 text-sm mb-1 dark:text-gray-100';
  permissionLabel.textContent = t('sharing.permission_label');
  const permissionSelectId = 'sharing-permission-select';
  permissionLabel.htmlFor = permissionSelectId;

  const permissionSelect = createSelectInput(permissionOptions, {
    options: permissionOptions,
    id: permissionSelectId,
    name: 'permission',
    value: 'read',
  });

  const permissionWrapper = document.createElement('div');
  permissionWrapper.append(permissionLabel, permissionSelect);

  // --- Error area ---------------------------------------------------------
  const errorMessage = document.createElement('p');
  errorMessage.className = 'text-sm text-red-500 hidden dark:text-red-300';
  errorMessage.setAttribute('role', 'alert');

  const submitButton = createButton(t('sharing.grant'), {
    variant: 'primary',
    onClick: () => void handleSubmit(),
  });
  submitButton.classList.add('self-start');
  body.append(grantsSection, pickerWrapper, permissionWrapper, submitButton, errorMessage);

  function showError(message: string): void {
    errorMessage.textContent = message;
    errorMessage.classList.remove('hidden');
  }

  function clearError(): void {
    errorMessage.textContent = '';
    errorMessage.classList.add('hidden');
  }

  async function mutate(action: () => Promise<void>, onError?: () => void): Promise<void> {
    if (body.disabled) return;
    clearError();
    body.disabled = true;
    try {
      await action();
    } catch {
      onError?.();
      const message = t('sharing.grant_failed');
      showError(message);
      showNotification(message, 'error');
    } finally {
      body.disabled = false;
    }
  }

  async function handleSubmit(): Promise<void> {
    const identifier = selectedUser?.username ?? pickerInput.value.trim();
    if (!identifier) {
      showError(t('sharing.grant_failed'));
      return;
    }
    const permission = permissionSelect.value === 'edit' ? 'edit' : 'read';
    await mutate(async () => {
      const updated = await grantShare(prompt.id, identifier, permission);
      updateShares([...shares.filter((share) => share.grantee.id !== updated.grantee.id), updated]);
      resetForm();
    });
  }

  function resetForm(): void {
    pickerInput.value = '';
    clearSelection();
    hideResults();
    permissionSelect.value = 'read';
    clearError();
  }

  void loadGrants();
  return body;
}
