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
import { escapeHtml, guardOnlineOnly, reportAppIssue, showElement } from './shared';
import { clearPromptFormErrors, showPromptErrorSummary, showPromptFieldError } from './prompt-form';
import {
  commitTagInput,
  getTagInputElement,
  loadAvailableTags,
  setSelectedTags,
} from './tag-autocomplete';
import { clearVersionCache } from './versions';
import { openEditorPanel } from './editor-panel';
import { closePromptEditor, promptCache } from './prompt-list';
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
  setPaginationControlsVisible: (visible: boolean) => void;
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
  if (!guardOnlineOnly()) return;

  void confirmPromptEditorDiscard(() => {
    openPromptEditor();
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

function openPromptEditor(): void {
  const editor = document.getElementById('prompt-editor');
  if (editor?.classList.contains('hidden')) history.pushState({ modal: 'editor' }, '');
  showElement(editor);
  setEditorSaveState('idle');
  if (editor) openEditorPanel(editor);
  requireCallbacks().setPaginationControlsVisible(false);
}

export function setEditorSaveState(state: 'idle' | 'dirty' | 'saving' | 'error'): void {
  const label = document.getElementById('editor-save-state');
  if (!label) return;
  const key =
    state === 'dirty'
      ? 'prompt.editorDirty'
      : state === 'saving'
        ? 'prompt.saving'
        : state === 'error'
          ? 'prompt.saveFailed'
          : 'prompt.editorIdle';
  label.textContent = t(key);
  label.dataset.state = state;
}

/** Recompute the label from the live form/session, including tag chips and undo. */
export function syncEditorSaveState(): void {
  const session = getPromptEditorSession();
  if (!session || session.saving) return;
  setEditorSaveState(hasUnsavedPromptChanges() ? 'dirty' : 'idle');
}

function setSaveButtonSaving(saving: boolean): void {
  const button = document.getElementById('save-prompt-btn') as HTMLButtonElement | null;
  if (!button) return;
  button.disabled = saving;
  const label = button.querySelector<HTMLElement>('[data-i18n="actions.save"]');
  if (label) label.textContent = saving ? t('prompt.saving') : t('actions.save');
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
  setEditorSaveState('saving');
  setSaveButtonSaving(true);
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
      showNotification(t('messages.saved'), 'success');
      if (response.headers.get('X-Version-Downgrade') === 'true') {
        showNotification(t('version.downgradeWarning'), 'warning');
      }
      if (getPromptEditorSession() === session) {
        session.baseline = submittedFields;
        setEditorSaveState(hasUnsavedPromptChanges() ? 'dirty' : 'idle');
        if (!isEditMode && responseData.prompt_id !== undefined) {
          form.dataset.mode = 'edit';
          form.dataset.id = String(responseData.prompt_id);
        }
        // Keep edits made after submission and honor any pending exit decision.
        if (!hasUnsavedPromptChanges() && !isConfirmingPromptDiscard()) {
          closePromptEditor();
        }
      }
      // Clear version cache for this prompt since a new version was created
      clearVersionCache(promptId);
      const callbacks = requireCallbacks();
      // Preserve filter state when refreshing the list
      void callbacks.loadPrompts();
      void loadAvailableTags(); // Refresh tag counts for autocomplete
      void callbacks.loadTags(); // Refresh sidebar tag list
    } else {
      setEditorSaveState('error');
      showNotification(
        `${t('messages.error')}: ${responseData.error || t('messages.unknownError')}`,
        'error'
      );
      if (response.status === 404 && promptId) requireCallbacks().onItemGone?.(promptId);
    }
  } catch (error) {
    setEditorSaveState('error');
    reportAppIssue('savePrompt', error, {
      mode: isEditMode ? 'edit' : 'create',
      promptId: promptId || null,
    });
    showNotification(t('messages.error'), 'error');
  } finally {
    session.saving = false;
    setSaveButtonSaving(false);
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
    const originalText = t('actions.copy');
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
  if (!guardOnlineOnly()) return;

  let prompt: PromptResponse;
  try {
    prompt = await apiGet<PromptResponse>(`/api/prompts/${id}`);
    // A deep-linked prompt outside the loaded list must not become a row.
    if (promptCache[id]) promptCache[id] = prompt;
  } catch (error) {
    reportAppIssue('loadPromptForEdit', error, { promptId: id });
    showNotification(t('messages.error'), 'error');
    reportIfGone(error, id);
    return;
  }

  try {
    await confirmPromptEditorDiscard(() => {
      openPromptEditor();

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

export async function deletePrompt(id: PromptId): Promise<void> {
  if (!guardOnlineOnly()) return;

  const cached = promptCache[id];
  const isSkill = cached !== undefined && isSkillItem(cached);
  const confirmed = await confirmAsync({
    title: t('trash.move'),
    message: t('trash.moveConfirmation'),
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
