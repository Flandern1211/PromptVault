/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { PromptResponse } from '@/types';
import { deleteSkill, isSkillItem } from '@/skills/skill-api';
import { t, tUnsafe } from '@/utils/i18n';
import { APIRequestError, apiDeleteWithHeaders, apiFetch, apiGet } from '@/utils/api';
import { showNotification } from '@/utils/notifications';
import { notifyTrashMove } from './trash-undo';
import { confirmAsync } from '@/utils/dialogs';
import { substitutePlaceholders } from '@/utils/placeholders';
import { escapeHtml, guardOnlineOnly, reportAppIssue } from './shared';
import {
  buildEditorAddress,
  getSelection,
  isValidRef,
  pushEditorAddress,
  readEditorAddress,
  replacePromptAddress,
} from './library-selection';
import { itemPermissions } from './list-row';
import { clearPromptFormErrors, showPromptErrorSummary, showPromptFieldError } from './prompt-form';
import {
  commitTagInput,
  getTagInputElement,
  loadAvailableTags,
  setSelectedTags,
} from './tag-autocomplete';
import { closePromptEditor, promptCache, setPromptEditorVisible } from './prompt-list';
import {
  confirmPromptEditorDiscard,
  getPromptEditorSession,
  hasUnsavedPromptChanges,
  isConfirmingPromptDiscard,
  readPromptEditorFields,
  startPromptEditorSession,
} from './prompt-editor-guard';
import type { PromptFieldError, PromptId } from './types';

export interface PromptEditorRefreshCallbacks {
  loadPrompts: () => Promise<void>;
  loadTags: () => Promise<void>;
  /** Items moved to Trash from here. */
  onDeleted?: (ids: PromptId[]) => void;
  /** An action found that the item no longer exists for this user (404). */
  onItemGone?: (id: PromptId) => void;
  /** The item changed in a way the list reload does not cover. */
  onItemChanged?: () => void;
}

let refreshCallbacks: PromptEditorRefreshCallbacks | null = null;

export function setPromptEditorRefreshCallbacks(callbacks: PromptEditorRefreshCallbacks): void {
  refreshCallbacks = callbacks;
}

function requireCallbacks(): PromptEditorRefreshCallbacks {
  if (!refreshCallbacks) {
    throw new Error('Prompt editor refresh callbacks not initialized');
  }
  return refreshCallbacks;
}

function reportIfGone(error: unknown, id: PromptId): void {
  if (error instanceof APIRequestError && error.status === 404) {
    requireCallbacks().onItemGone?.(id);
  }
}

export function showNewPromptForm(): void {
  if (!guardOnlineOnly()) {
    if (readEditorAddress()) replacePromptAddress(null);
    return;
  }
  if (getSelection().view === 'skills') {
    window.location.assign('/prompts/new');
    return;
  }
  if (getPromptEditorSession()) return;

  void confirmPromptEditorDiscard(() => {
    openPromptEditor(null);
    const form = document.querySelector<HTMLFormElement>('#prompt-form');
    form?.reset();
    if (form) {
      delete form.dataset.mode;
      delete form.dataset.id;
    }
    resetPromptEditorFields([]);
    startPromptEditorSession();
  });
}

function resetPromptEditorFields(tags: string[]): void {
  clearPromptFormErrors();
  document.querySelector<HTMLDetailsElement>('#prompt-version-options')?.removeAttribute('open');
  setSelectedTags(tags);
  const tagInput = getTagInputElement();
  if (tagInput) tagInput.value = '';
}

function openPromptEditor(ref: string | null): void {
  if (window.location.pathname !== buildEditorAddress(ref)) pushEditorAddress(ref);
  const heading = document.getElementById('prompt-editor-title');
  if (heading) {
    const key = ref === null ? 'nav.newPrompt' : 'actions.editPrompt';
    heading.dataset.i18n = key;
    heading.textContent = t(key);
  }
  setPromptEditorVisible(true);
}

export function openAddressedEditor(): boolean {
  const address = readEditorAddress();
  if (!address) return false;
  if (address.ref === null) showNewPromptForm();
  else void editPrompt(address.ref);
  return true;
}

export async function handlePromptSubmit(event: SubmitEvent): Promise<void> {
  event.preventDefault();

  const form = event.currentTarget as HTMLFormElement | null;
  if (!form) {
    return;
  }

  if (!guardOnlineOnly()) return;

  const session = getPromptEditorSession();
  if (!session || session.saving) return;

  const tagInput = getTagInputElement();
  if (tagInput) {
    commitTagInput(tagInput);
  }
  const formData = new FormData(form);
  const submittedFields = readPromptEditorFields();
  const isEditMode = form.dataset.mode === 'edit';
  const promptId = form.dataset.id;

  clearPromptFormErrors();

  // Client-side required checks to avoid native browser messages
  const titleValue = formData.get('title');
  const title = typeof titleValue === 'string' ? titleValue.trim() : '';
  const promptValue = formData.get('prompt');
  const promptContent = typeof promptValue === 'string' ? promptValue.trim() : '';
  const errors: PromptFieldError[] = [];

  if (!title) {
    errors.push({
      fieldId: 'prompt-title',
      errorId: 'prompt-title-error',
      messageKey: 'validation.titleRequired',
    });
  }

  if (!promptContent) {
    errors.push({
      fieldId: 'prompt-content',
      errorId: 'prompt-content-error',
      messageKey: 'validation.contentRequired',
    });
  }

  // Validate semantic version format if provided
  const semVerValue = formData.get('semantic_version');
  const semVer = typeof semVerValue === 'string' ? semVerValue.trim() : '';
  if (semVer && !/^\d+\.\d+\.\d+$/.test(semVer)) {
    const options = document.querySelector<HTMLDetailsElement>('#prompt-version-options');
    if (options) options.open = true;
    errors.push({
      fieldId: 'semantic-version',
      errorId: 'semantic-version-error',
      messageKey: 'validation.semanticVersionFormat',
    });
  }

  if (errors.length > 0) {
    errors.forEach((err) => {
      showPromptFieldError(err.fieldId, err.errorId, err.messageKey, false);
    });
    showPromptErrorSummary(errors, escapeHtml);
    return;
  }

  session.saving = true;
  try {
    let url = '/api/prompts';
    let method = 'POST';

    if (isEditMode && promptId) {
      url = `/api/prompts/${promptId}`;
      method = 'PUT';
    }

    const response = await fetch(url, {
      method: method,
      body: formData,
    });

    const responseData = (await response.json()) as { error?: string; prompt_id?: number };

    if (response.ok) {
      if (response.headers.get('X-Version-Downgrade') === 'true') {
        showNotification(t('version.downgradeWarning'), 'warning');
      }
      const savedRef = isEditMode ? promptId : responseData.prompt_id?.toString();
      showNotification(t('prompt.saved'), 'success');
      if (getPromptEditorSession() === session) {
        session.baseline = submittedFields;
        if (!isEditMode && responseData.prompt_id !== undefined) {
          form.dataset.mode = 'edit';
          form.dataset.id = String(responseData.prompt_id);
          if (savedRef) history.replaceState(history.state, '', buildEditorAddress(savedRef));
        }
        // Keep edits made after submission and honor any pending exit decision.
        if (!hasUnsavedPromptChanges() && !isConfirmingPromptDiscard()) {
          closePromptEditor(savedRef);
        }
      }
      const callbacks = requireCallbacks();
      // Preserve filter state when refreshing the list
      void callbacks.loadPrompts();
      void loadAvailableTags(); // Refresh tag counts for autocomplete
      void callbacks.loadTags(); // Refresh sidebar tag list
    } else {
      showNotification(
        `${t('messages.error')}: ${responseData.error || t('messages.unknownError')}`,
        'error'
      );
      if (response.status === 404 && promptId) requireCallbacks().onItemGone?.(promptId);
    }
  } catch (error) {
    reportAppIssue('savePrompt', error, {
      mode: isEditMode ? 'edit' : 'create',
      promptId: promptId || null,
    });
    showNotification(t('messages.error'), 'error');
  } finally {
    session.saving = false;
  }
}

async function writeTextToClipboardRaw(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (error) {
      reportAppIssue('clipboardWrite', error, { strategy: 'navigator.clipboard' }, 'warning');
    }
  }

  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.setAttribute('readonly', '');
  textArea.className = 'clipboard-helper';
  document.body.appendChild(textArea);
  try {
    textArea.focus();
    textArea.select();
    document.execCommand('copy');
  } finally {
    document.body.removeChild(textArea);
  }
}

/** Copy the prompt with its version label, using the pane's placeholder values. */
export async function copyPromptWithVersion(
  id: PromptId,
  values: Map<string, string> = new Map()
): Promise<void> {
  try {
    // apiFetch refreshes an expired access token and retries once.
    const data = await apiFetch<{ content: string; semantic_version: string }>(
      `/api/prompts/${id}/copy-with-version`,
      { method: 'POST' }
    );
    await writeTextToClipboardRaw(substitutePlaceholders(data.content, values));
    showNotification(t('version.copiedWithMetadata'), 'success');
    requireCallbacks().onItemChanged?.();
  } catch (error) {
    if (error instanceof APIRequestError && error.status === 409) {
      showNotification(t('version.noVersionForCopy'), 'error');
      return;
    }
    reportAppIssue('copyPromptWithVersion', error, { promptId: id });
    showNotification(t('messages.copyFailed'), 'error');
    reportIfGone(error, id);
  }
}

/** Copy text for a prompt, with the usual success and failure feedback. */
export function copyPromptText(text: string, id: PromptId): void {
  copyTextToClipboard(text, id);
}

function copyTextToClipboard(textToCopy: string, id: PromptId): void {
  if (typeof textToCopy !== 'string') {
    showCopyFeedback(id, 'messages.copyFailed');
    return;
  }

  // Try modern Clipboard API first
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard
      .writeText(textToCopy)
      .then(() => {
        showCopyFeedback(id, 'messages.copied');
      })
      .catch((error) => {
        reportAppIssue('clipboardWrite', error, { strategy: 'navigator.clipboard' }, 'warning');
        fallbackCopyTextToClipboard(textToCopy, id);
      });
    return;
  }

  // Fallback for older browsers or non-HTTPS
  fallbackCopyTextToClipboard(textToCopy, id);
}

function fallbackCopyTextToClipboard(text: string, id: PromptId): void {
  // Create a temporary textarea element
  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.setAttribute('readonly', '');
  textArea.className = 'clipboard-helper';
  document.body.appendChild(textArea);

  try {
    textArea.focus();
    textArea.select();
    textArea.setSelectionRange(0, textArea.value.length);

    // Modern Clipboard API is tried first, this fallback is for older browsers/non-HTTPS
    // Note: document.execCommand is deprecated but necessary for browser compatibility
    const successful = document.execCommand('copy');
    if (successful) {
      showCopyFeedback(id, 'messages.copied');
    } else {
      showCopyFeedback(id, 'messages.copyFailed');
    }
  } catch (error) {
    reportAppIssue('clipboardFallback', error, {}, 'warning');
    showCopyFeedback(id, 'messages.copyFailed');
  } finally {
    document.body.removeChild(textArea);
  }
}

function showCopyFeedback(id: PromptId, message: string): void {
  const btn = document.querySelector<HTMLButtonElement>(`.copy-btn[data-id="${id}"]`);
  const label = btn?.querySelector<HTMLElement>('[data-copy-label]') ?? btn;
  if (label) {
    // A skill's button reads "Copy SKILL.md": its label names its own key.
    const labelKey = label.dataset.copyLabel;
    const originalText = labelKey ? tUnsafe(labelKey) : t('actions.copy');
    // Use translated message if it's a key, otherwise use as-is
    const translatedMessage = tUnsafe(message) !== message ? tUnsafe(message) : message;
    label.textContent = translatedMessage;
    setTimeout(() => (label.textContent = originalText), 2000);
  }
  // The label swap is invisible to assistive tech; the toast is a polite live region
  // for success and an assertive alert for failure.
  const failed = message === 'messages.copyFailed';
  showNotification(tUnsafe(message), failed ? 'error' : 'success', 2500);
}

export async function editPrompt(id: PromptId): Promise<void> {
  const origin = window.location.pathname;
  const addressed = readEditorAddress()?.ref === id;
  if (!guardOnlineOnly() || !isValidRef(id)) {
    if (addressed) replacePromptAddress(isValidRef(id) ? id : null);
    return;
  }

  const originalEditorSession = getPromptEditorSession();

  let prompt: PromptResponse;
  try {
    prompt = await apiGet<PromptResponse>(`/api/prompts/${id}`);
    if (window.location.pathname !== origin || getPromptEditorSession() !== originalEditorSession)
      return;
    if (isSkillItem(prompt) || !itemPermissions(prompt).canEdit) {
      if (addressed) replacePromptAddress(id);
      return;
    }
    // A deep-linked prompt outside the loaded list must not become a row.
    if (promptCache[id]) promptCache[id] = prompt;
  } catch (error) {
    if (window.location.pathname !== origin || getPromptEditorSession() !== originalEditorSession)
      return;
    if (addressed) replacePromptAddress(id);
    reportAppIssue('loadPromptForEdit', error, { promptId: id });
    showNotification(t('messages.error'), 'error');
    reportIfGone(error, id);
    return;
  }

  try {
    await confirmPromptEditorDiscard(() => {
      openPromptEditor(id);

      // Populate form
      const promptTitle = document.getElementById('prompt-title') as HTMLInputElement | null;
      const promptContent = document.getElementById('prompt-content') as HTMLTextAreaElement | null;
      const promptCategory = document.getElementById('prompt-category') as HTMLInputElement | null;
      const commitMessage = document.getElementById('commit-message') as HTMLInputElement | null;
      if (promptTitle) promptTitle.value = prompt.title || '';
      if (promptContent) promptContent.value = prompt.prompt || '';
      if (promptCategory) promptCategory.value = prompt.category || '';
      resetPromptEditorFields(prompt.tags ?? []);
      if (commitMessage) commitMessage.value = ''; // Clear commit message for new edit
      const semVerInput = document.getElementById('semantic-version') as HTMLInputElement | null;
      if (semVerInput) semVerInput.value = prompt.semantic_version || '';

      // Change form to update mode
      const form = document.getElementById('prompt-form') as HTMLFormElement | null;
      if (form) {
        form.dataset.mode = 'edit';
        form.dataset.id = id;
      }
      // Counters must reflect the loaded content before any typing.
      document.dispatchEvent(new CustomEvent('promptvault:editor-populated'));
      startPromptEditorSession();
    });
  } catch (error) {
    reportAppIssue('loadPromptForEdit', error, { promptId: id });
  }
}

/** Move a prompt, or a skill when `kind` says so or the list knows it, to Trash. */
export async function deletePrompt(id: PromptId, kind?: 'skill'): Promise<void> {
  if (!guardOnlineOnly()) return;

  const cached = promptCache[id];
  const isSkill = kind === 'skill' || (cached !== undefined && isSkillItem(cached));
  const confirmed = await confirmAsync({
    title: t('trash.move'),
    message: t('trash.moveConfirmation'),
    closeOnBack: true,
    confirmLabel: t('trash.move'),
    cancelLabel: t('actions.cancel'),
  });
  if (!confirmed) return;

  try {
    const operationId = isSkill
      ? await deleteSkill(parseInt(id, 10))
      : (await apiDeleteWithHeaders(`/api/prompts/${id}`)).get('X-Undo-Operation-Id');
    const callbacks = requireCallbacks();
    const refresh = async (): Promise<void> => {
      await Promise.all([callbacks.loadPrompts(), loadAvailableTags(), callbacks.loadTags()]);
    };
    callbacks.onDeleted?.([id]);
    notifyTrashMove(operationId, refresh);
    await refresh();
  } catch (error) {
    reportAppIssue('deletePrompt', error, { promptId: id });
    showNotification(t('messages.error'), 'error');
    reportIfGone(error, id);
  }
}

/**
 * Toggle the favourite flag from the reading pane. `apply` updates the pane and
 * the row at once, and again to revert if the server refuses.
 */
export async function toggleFavorite(
  id: PromptId,
  current: boolean,
  apply: (favorite: boolean) => void
): Promise<void> {
  apply(!current);
  try {
    await apiFetch<void>(`/api/prompts/${id}/favorite`, { method: 'PUT' });
  } catch (error) {
    apply(current);
    reportAppIssue('toggleFavorite', error, { promptId: id });
    showNotification(t('messages.error'), 'error');
    reportIfGone(error, id);
  }
}
