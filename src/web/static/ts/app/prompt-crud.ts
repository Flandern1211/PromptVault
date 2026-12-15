/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { PromptResponse } from '@/types';
import { deleteSkill, isSkillItem, updateSkill } from '@/skills/skill-api';
import { setTranslatedText, t, tUnsafe } from '@/utils/i18n';
import type { TranslationKey } from '@/types/i18n';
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
import { findRowLink } from './list-row';
import { closePromptEditor, promptCache, restoreListItem } from './prompt-list';
import { currentPaneItem } from './reading-pane';
import { promptIdKey } from './favorite-control';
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
    beginEditorSession();
  });
}

function resetPromptEditorFields(tags: string[]): void {
  clearPromptFormErrors();
  document.querySelector<HTMLDetailsElement>('#prompt-version-options')?.removeAttribute('open');
  setSelectedTags(tags);
  const tagInput = getTagInputElement();
  if (tagInput) tagInput.value = '';
}

function openPromptEditor(returnFocusTo?: () => HTMLElement | null): void {
  const editor = document.getElementById('prompt-editor');
  if (editor?.classList.contains('hidden')) history.pushState({ modal: 'editor' }, '');
  showElement(editor);
  // The editor has no baseline yet: say so, rather than claim the form is
  // saved before its session exists. beginEditorSession() settles it.
  setEditorSaveStateLabel('prompt.editorUnstarted');
  if (editor) openEditorPanel(editor, returnFocusTo ? { returnFocusTo } : {});
  requireCallbacks().setPaginationControlsVisible(false);
}

export function setEditorSaveState(state: 'idle' | 'dirty' | 'saving' | 'error'): void {
  const key =
    state === 'dirty'
      ? 'prompt.editorDirty'
      : state === 'saving'
        ? 'prompt.saving'
        : state === 'error'
          ? 'prompt.saveFailed'
          : 'prompt.editorIdle';
  setEditorSaveStateLabel(key, state);
}

/** Write one label, from a key or a state, without deciding which it is. */
function setEditorSaveStateLabel(key: TranslationKey, state?: string): void {
  const label = document.getElementById('editor-save-state');
  if (!label) return;
  label.textContent = t(key);
  label.dataset.state = state ?? key;
}

/** Recompute the label from the live form/session, including tag chips and undo. */
export function syncEditorSaveState(): void {
  const session = getPromptEditorSession();
  if (!session || session.saving) return;
  setEditorSaveState(hasUnsavedPromptChanges() ? 'dirty' : 'idle');
}

/**
 * Start the edit session from the form as it now stands, then read the
 * label. Nothing is saved yet, but the editor only claims "All changes
 * saved" when there is a baseline to compare against.
 */
function beginEditorSession(): void {
  startPromptEditorSession();
  syncEditorSaveState();
}

function setSaveButtonSaving(saving: boolean): void {
  const button = document.getElementById('save-prompt-btn') as HTMLButtonElement | null;
  if (!button) return;
  button.disabled = saving;
  let label = button.querySelector<HTMLElement>('[data-i18n="actions.save"]');
  if (!label) {
    const icon = button.querySelector('svg');
    button.replaceChildren();
    if (icon) button.appendChild(icon);
    label = document.createElement('span');
    label.dataset.i18n = 'actions.save';
    button.appendChild(label);
  }
  label.textContent = saving ? t('prompt.saving') : t('actions.save');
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
      const downgraded = response.headers.get('X-Version-Downgrade') === 'true';
      showNotification(
        t(downgraded ? 'version.downgradeWarning' : 'messages.saved'),
        downgraded ? 'warning' : 'success'
      );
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
      // The pane still holds the body as it was before this save; copy from
      // the row would otherwise read the old text.
      callbacks.onItemChanged?.();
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
    if (!document.execCommand('copy')) throw new Error('Clipboard copy was rejected');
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

/** Copy text for a prompt, resolving only after clipboard feedback is shown. */
export async function copyPromptText(textToCopy: string, id: PromptId): Promise<boolean> {
  if (typeof textToCopy !== 'string') {
    showCopyFeedback(id, 'messages.copyFailed');
    return false;
  }

  try {
    await writeTextToClipboardRaw(textToCopy);
    showCopyFeedback(id, 'messages.copied');
    return true;
  } catch (error) {
    reportAppIssue('clipboardWrite', error, { strategy: 'clipboard' }, 'warning');
    showCopyFeedback(id, 'messages.copyFailed');
    return false;
  }
}

function showCopyFeedback(id: PromptId, message: string): void {
  // A prompt shows in two places at most: its row and the pane's copy bar.
  // Both carry the label, so both say what happened: screen readers hear the
  // live label, and sighted users see the row's button become "Copied".
  const failed = message === 'messages.copyFailed';
  const shown = failed ? 'messages.copyFailed' : 'messages.copied';
  for (const label of document.querySelectorAll<HTMLElement>(
    `.copy-btn[data-id="${promptIdKey(id)}"] [data-copy-label]`
  )) {
    // A label that only a screen reader reaches gets the full sentence; the
    // row's visible one gets the short form so the button stays narrow.
    const srOnly = label.classList.contains('sr-only');
    // The visible row label stays short; the toast below carries the detail.
    label.textContent = !srOnly && !failed ? t('messages.copied') : t(shown);
    window.setTimeout(() => (label.textContent = srOnly ? '' : t('actions.copy')), 2000);
  }
  // The toast is a polite live region for success and an assertive alert for
  // failure, so the result is announced even when focus has moved on.
  showNotification(tUnsafe(message), failed ? 'error' : 'success', 2500);
}

/**
 * A prompt whose body could not be fetched for editing stays on screen: mark
 * its row `aria-busy="true"` (the edit did not open), announce the failure in
 * the polite status line, and keep keyboard focus on the row or pane title.
 */
function revealPromptEditorProblem(id: PromptId): void {
  const list = document.getElementById('prompts-list');
  const row = list ? findRowLink(list, id)?.closest<HTMLElement>('.prompt-item') : null;
  row?.setAttribute('aria-busy', 'true');
  const status = document.getElementById('library-result-count');
  if (status) setTranslatedText(status, 'prompt.editLoadFailed', {});
  const focusTarget =
    row?.querySelector<HTMLElement>('.row-link') ??
    document.querySelector<HTMLElement>('#reading-pane .pane-title');
  focusTarget?.focus({ preventScroll: true });
}

/**
 * Focus for the way back from the editor when it was not the opener: below
 * `lg` the editor replaces the full-screen reading pane, so the pane's own
 * menu (where Edit lives) is the right place to land.
 */
function editorReturnTarget(): HTMLElement | null {
  return (
    // The pane's menu, which holds Edit, is its most specific control.
    document.querySelector<HTMLElement>('#reading-pane [data-pane-focus="menu"]') ??
    document.querySelector<HTMLElement>('#reading-pane .pane-title') ??
    document.querySelector<HTMLElement>('#prompts-list .row-link')
  );
}

export async function editPrompt(id: PromptId): Promise<void> {
  if (!guardOnlineOnly()) return;

  let prompt: PromptResponse;
  try {
    prompt = await apiGet<PromptResponse>(`/api/prompts/${id}`);
    // A deep-linked prompt outside the loaded list must not become a row.
    if (promptCache[id]) promptCache[id] = prompt;
    // The body arrived, so the edit is no longer blocked by a failed load.
    findRowLink(document.getElementById('prompts-list') ?? document.body, id)
      ?.closest<HTMLElement>('.prompt-item')
      ?.removeAttribute('aria-busy');
  } catch (error) {
    reportAppIssue('loadPromptForEdit', error, { promptId: id });
    showNotification(t('messages.error'), 'error');
    if (error instanceof APIRequestError && error.status === 404) {
      reportIfGone(error, id);
      return;
    }
    // Anything else leaves the prompt on screen: say so where it is and keep
    // focus on it, so a swipe that failed does not silently do nothing.
    revealPromptEditorProblem(id);
    return;
  }

  try {
    await confirmPromptEditorDiscard(() => {
      openPromptEditor(editorReturnTarget);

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
      beginEditorSession();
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

// The favourite path takes rows out of the Favorites view and puts them back.
export { restoreListItem };

/** Toggles of one item run in order, so a fast double click cannot reorder them. */
const favoriteQueues = new Map<string, Promise<unknown>>();
/**
 * Per item, whether a click is waiting behind the request in flight. That
 * waiting click computes its value only once the request has stored its
 * result, so it never asks for a value the server already holds.
 */
const favoriteQueued = new Set<string>();
/** The last value the server stored for an item, when its answer said so. */
const favoriteStored = new Map<string, boolean>();
/**
 * The flag each click started from, recorded when the click is made. The
 * star and the row show the new value at once, so a click waiting in the
 * queue reads this instead of what is on screen, and a failed request that
 * puts the old value back cannot steer the next click into asking for the
 * value the server already holds.
 */
const favoriteAsked = new Map<string, boolean>();

/** One id per item: the star, the row and the pane may each pass a number or its string form. */
function favoriteKey(id: PromptId, kind: 'prompt' | 'skill'): string {
  return `${kind}:${promptIdKey(id)}`;
}

/**
 * What the row or the pane shows for an item, if either of them holds it. A
 * pane showing another item says nothing about this one.
 */
function shownFavorite(id: PromptId, kind: 'prompt' | 'skill'): boolean | undefined {
  const shown = promptCache[promptIdKey(id)] ?? currentPaneItem();
  if (!shown || promptIdKey(shown.id) !== promptIdKey(id)) return undefined;
  if ((kind === 'skill') !== isSkillItem(shown)) return undefined;
  return typeof shown.favorite === 'boolean' ? shown.favorite : undefined;
}

/**
 * Store the favourite flag from the pane or a row, one request per item at a
 * time, and resolve to the value the server ended with. Each click asks for
 * the opposite of the flag its star showed when it was clicked, and sends
 * that value explicitly, so a retry can never flip the stored flag and the UI
 * and the stored value cannot drift apart.
 */
export async function setFavorite(
  id: PromptId,
  kind: 'prompt' | 'skill',
  apply: (favorite: boolean) => void
): Promise<boolean | null> {
  const key = favoriteKey(id, kind);
  const previous = favoriteQueues.get(key);
  if (previous) favoriteQueued.add(key);
  // The click is answered by the flag its star showed when it was made, not
  // by what is on screen when its turn comes: the star and the row already
  // show the new value, and a failed request may have put the old one back.
  const asked = shownFavorite(id, kind) ?? favoriteStored.get(key) ?? false;
  const run = (previous ?? Promise.resolve()).then(async (): Promise<boolean | null> => {
    const before = favoriteAsked.get(key) ?? asked;
    const target = !before;
    favoriteAsked.delete(key);
    favoriteQueued.delete(key);
    apply(target);
    try {
      const response =
        kind === 'skill'
          ? // Skills store the flag in their own metadata (owner-only PATCH).
            await updateSkill(Number(id), { favorite: target })
          : await apiFetch<{ favorite?: unknown } | undefined>(`/api/prompts/${id}/favorite`, {
              method: 'PUT',
              body: JSON.stringify({ favorite: target }),
            });
      const stored = typeof response?.favorite === 'boolean' ? response.favorite : target;
      favoriteStored.set(key, stored);
      if (stored !== target) apply(stored);
      return stored;
    } catch (error) {
      reportAppIssue('setFavorite', error, { promptId: id });
      showNotification(t('messages.error'), 'error');
      reportIfGone(error, id);
      favoriteAsked.delete(key);
      // A click already waiting behind this one still decides the final value.
      if (favoriteQueued.has(key)) return null;
      // Put back what was on screen before this click.
      apply(before);
      return before;
    }
  });
  favoriteQueues.set(key, run);
  // The click ran against this flag; a click waiting behind it starts there.
  favoriteAsked.set(key, asked);
  try {
    return await run;
  } finally {
    if (favoriteQueues.get(key) === run) {
      favoriteQueues.delete(key);
      favoriteQueued.delete(key);
    }
  }
}
