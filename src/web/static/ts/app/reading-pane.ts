/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * The reading pane (014-library-reading-pane): follows the selection, loads
 * the prompt through the access-checked API and shows one of the pane states.
 *
 * Every load carries a token; a response whose token is no longer current is
 * dropped, so the pane always shows the latest selection (FR-014).
 */

import type { ItemResponse, PromptResponse, PromptSummary } from '@/types';
import type { PromptId } from './types';
import type { PaneState, SelectionChange, SelectionState } from '@/types/library-selection';
import { APIRequestError, apiGet } from '@/utils/api';
import { t } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import { substitutePlaceholders } from '@/utils/placeholders';
import { getSkill, getSkillFileContent, isSkillItem } from '@/skills/skill-api';
import {
  announceSelection,
  clearSelection,
  getSelection,
  goBack,
  isValidRef,
  rowTitle,
  subscribeSelection,
} from './library-selection';
import { findRowLink, getItemActionHandlers, isWideLayout } from './list-row';
import {
  createLoadingView,
  createMessageView,
  createPromptView,
  createSkillView,
  setFavoriteState,
  type PromptViewHandlers,
} from './pane-views';
import { copyPromptText } from './prompt-crud';
import { promptIdKey } from './favorite-control';
import { promptCache, removeListItem } from './prompt-list';
import { reportAppIssue } from './shared';

/** Quiet time before loading a prompt reached with Up or Down (research R5). */
export const KEYBOARD_SETTLE_MS = 120;

const PANE_ID = 'reading-pane';
const OPEN_ATTRIBUTE = 'data-pane-open';

let paneState: PaneState = 'nothing-selected';
let paneToken = 0;
let controller: AbortController | null = null;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let currentItem: ItemResponse | null = null;
/** Values typed into the placeholder fields. Cleared on every selection change. */
const values = new Map<string, string>();
let focusWhenReady = false;
/** Focus was in the pane when a loading view replaced it. */
let refocusWhenReady = false;
let listIsEmpty = false;
let savedScrollY = 0;
let unsubscribe: (() => void) | null = null;

export function getPaneState(): PaneState {
  return paneState;
}

function pane(): HTMLElement | null {
  return document.getElementById(PANE_ID);
}

function viewTitle(): string {
  return t(`views.${getSelection().view}.title`);
}

function backOptions(): { viewTitle: string; onBack: () => void } {
  return { viewTitle: viewTitle(), onBack: goBack };
}

/** Replace the pane content, keeping focus on the equivalent control. */
function show(state: PaneState, content: HTMLElement | null): void {
  paneState = state;
  const container = pane();
  if (!container) return;

  const active = document.activeElement as HTMLElement | null;
  const hadFocus = active !== null && container.contains(active);
  const focusKey = hadFocus ? active.dataset.paneFocus : undefined;
  container.dataset.paneState = state;
  if (content) container.replaceChildren(content);
  else container.replaceChildren();

  const isFinal = state !== 'loading';
  const target = focusKey
    ? container.querySelector<HTMLElement>(`[data-pane-focus="${focusKey}"]`)
    : null;
  // Only take focus back if it did not move elsewhere while loading.
  const dropped = refocusWhenReady && document.activeElement === document.body;
  if (isFinal) refocusWhenReady = false;

  if (focusWhenReady && isFinal) {
    focusWhenReady = false;
    focusPaneHeading();
  } else if (target) {
    target.focus({ preventScroll: true });
  } else if ((hadFocus && isFinal) || dropped) {
    focusPaneHeading();
  } else if (hadFocus) {
    refocusWhenReady = true;
  }
}

export function focusPaneHeading(): void {
  pane()?.querySelector<HTMLElement>('.pane-title')?.focus({ preventScroll: true });
}

function showNothingSelected(): void {
  if (listIsEmpty) {
    // The list carries the empty-library state; the pane stays out of the way.
    show('empty-library', null);
    return;
  }
  show(
    'nothing-selected',
    createMessageView({
      icon: 'nothing',
      title: t('library.pane.nothingTitle'),
      body: t('library.pane.nothingBody'),
    })
  );
}

/** The same state for unknown, forbidden, trashed and malformed references. */
function showNotFound(offline = false): void {
  if (offline && currentItem && !isSkillItem(currentItem)) {
    showOfflineSummary(currentItem as PromptSummary);
    return;
  }
  currentItem = null;
  show(
    offline ? 'offline-not-found' : 'not-found',
    createMessageView({
      icon: 'notFound',
      title: t('library.pane.notFoundTitle'),
      body: offline ? t('offline.unavailableOffline') : t('library.pane.notFoundBody'),
      action: { label: t('library.pane.backToLibrary'), onClick: () => clearSelection() },
      back: backOptions(),
    })
  );
}

function showLoadError(): void {
  show(
    'load-error',
    createMessageView({
      icon: 'notFound',
      title: t('library.pane.loadError'),
      body: t('messages.unknownError'),
      action: { label: t('actions.retry'), onClick: () => void load(getSelection()) },
      back: backOptions(),
    })
  );
}

function promptHandlers(prompt: PromptResponse): PromptViewHandlers {
  const id = String(prompt.id);
  const actions = () => getItemActionHandlers();
  return {
    onBack: goBack,
    onCopy: () => copyPromptText(substitutePlaceholders(prompt.prompt ?? '', values), id),
    onCopyPrompt: () => actions()?.onCopy(id, 'prompt') ?? Promise.resolve(false),
    onToggleFavorite: async () => {
      await actions()?.onToggleFavorite(prompt);
    },
    onFavoriteToggle: (next) =>
      actions()?.onFavoriteToggle('prompt', id, next) ?? Promise.resolve(null),
    onEdit: () => actions()?.onEdit(id),
    onCopyWithVersion: () => actions()?.onCopyWithVersion(id, new Map(values)),
    onHistory: () => actions()?.onShowHistory(prompt.id, prompt.title),
    onShare: () => actions()?.onShare(prompt),
    onDelete: () => actions()?.onDelete(id),
  };
}

/** Copy from a row through the same full-body and placeholder path as the pane. */
export async function copyRowPrompt(
  id: PromptId,
  kind: 'prompt' | 'skill' = 'prompt'
): Promise<boolean> {
  try {
    if (kind === 'skill') return await copyRowSkill(id);
    const current = currentItem;
    const samePrompt = Boolean(
      current &&
      !isSkillItem(current) &&
      String(current.id) === String(id) &&
      typeof current.prompt === 'string'
    );
    const prompt = samePrompt
      ? (current as PromptResponse)
      : await apiGet<PromptResponse>(`/api/prompts/${id}`);
    const copyValues = samePrompt ? values : new Map<string, string>();
    return await copyPromptText(substitutePlaceholders(prompt.prompt ?? '', copyValues), id);
  } catch (error) {
    reportAppIssue('copyRowPrompt', error, { promptId: id });
    showNotification(t('messages.copyFailed'), 'error');
    return false;
  }
}

/**
 * A skill has no prompt body: copy its SKILL.md, the entry point of the
 * package, through the skills API rather than the prompt endpoint.
 */
async function copyRowSkill(id: PromptId): Promise<boolean> {
  const skill = await getSkill(Number(id));
  const entry =
    skill.files.find((file) => file.path === 'SKILL.md') ??
    skill.files.find((file) => file.is_text);
  if (!entry) {
    showNotification(t('messages.copyFailed'), 'error');
    return false;
  }
  const file = await getSkillFileContent(skill.id, entry.path);
  if (!file.is_text || typeof file.text !== 'string') {
    showNotification(t('messages.copyFailed'), 'error');
    return false;
  }
  return copyPromptText(file.text, id);
}

/** Merge a fresher item or list summary without erasing a loaded prompt body. */
function mergeItemSummary<T extends ItemResponse>(current: T, summary: ItemResponse): T {
  const merged = { ...current } as Record<string, unknown>;
  for (const [key, value] of Object.entries(summary)) {
    // List responses deliberately omit the body. A summary must not erase the
    // full prompt already loaded in the pane.
    if (
      key === 'prompt' &&
      value === null &&
      'prompt' in current &&
      typeof current.prompt === 'string'
    )
      continue;
    if (value !== undefined) merged[key] = value;
  }
  return merged as T;
}

/** Copy what a fetched or saved item knows into the row the list keeps. */
function syncRowSummary(id: string, item: ItemResponse): void {
  const cached = promptCache[id];
  if (!cached || cached === item) return;
  promptCache[id] = mergeItemSummary(cached, item);
}

/** The item on screen in the pane, if any (the list cache may not hold it). */
export function currentPaneItem(): ItemResponse | null {
  return currentItem;
}

/** The pane needs the body; a list summary alone is replaced by the fetched prompt. */
function isFullPrompt(item: ItemResponse): item is PromptResponse {
  return !isSkillItem(item) && typeof item.prompt === 'string';
}

function showPrompt(prompt: PromptResponse): void {
  currentItem = prompt;
  show('ready', createPromptView(prompt, values, viewTitle(), promptHandlers(prompt)));
}

function showSkill(item: ItemResponse): void {
  if (!isSkillItem(item)) {
    clearSelection();
    return;
  }
  currentItem = item;
  // The summary is a selection too: the pane overlays the list on wide screens.
  document.body.setAttribute(OPEN_ATTRIBUTE, '');
  currentSkillId = String(item.id);
  show(
    'skill-summary',
    createSkillView(
      item,
      () => getItemActionHandlers()?.onOpenSkill(item.id),
      (next) =>
        getItemActionHandlers()?.onFavoriteToggle('skill', String(item.id), next) ??
        Promise.resolve(null)
    )
  );
}

function cancelPending(): number {
  if (settleTimer !== null) clearTimeout(settleTimer);
  settleTimer = null;
  controller?.abort();
  controller = null;
  return ++paneToken;
}

function fetchItem(ref: string): Promise<ItemResponse> {
  controller = new AbortController();
  return apiGet<ItemResponse>(`/api/prompts/${ref}`, { signal: controller.signal });
}

/** Load the selected prompt. Skills have no address, so a skill id is not found. */
async function load(selection: SelectionState): Promise<void> {
  const ref = selection.ref;
  if (ref === null) return;
  const token = cancelPending();
  try {
    const item = await fetchItem(ref);
    if (token !== paneToken) return;
    if (!isFullPrompt(item)) {
      showNotFound();
      return;
    }
    showPrompt(item);
    // A deep link outside the loaded list could not be announced by its row.
    if (!rowTitle(ref)) announceSelection(item.title);
  } catch (error) {
    if (token !== paneToken) return;
    if (error instanceof APIRequestError) {
      if (error.status === 404) handleItemGone(ref);
      else showLoadError();
      return;
    }
    reportAppIssue('loadPromptForPane', error, { promptId: ref }, 'warning');
    showUnreachable(ref);
  }
}

/** Offline, a prompt listed from the cache can still be read and copied. */
function showUnreachable(ref: string): void {
  const cached = promptCache[promptIdKey(ref)];
  if (cached && isFullPrompt(cached)) showPrompt(cached);
  // A list summary has no body, but its preview is still something to read.
  else if (cached && !navigator.onLine && !isSkillItem(cached)) {
    showOfflineSummary(cached);
  } else if (!navigator.onLine) showNotFound(true);
  else showLoadError();
}

/** Offline: the summary of a prompt the device cannot reach, but can still show. */
function showOfflineSummary(item: PromptSummary): void {
  // A prompt read before going offline keeps its whole body as the preview.
  const preview = (isFullPrompt(item) ? item.prompt : item.preview) ?? '';
  const paneItem = promptCache[promptIdKey(item.id)];
  if (paneItem) currentItem = paneItem;
  show(
    'offline-not-found',
    createMessageView({
      icon: 'notFound',
      title: item.title,
      body: t('offline.unavailableOffline'),
      ...(preview ? { preview } : {}),
      action: { label: t('actions.retry'), onClick: () => void load(getSelection()) },
      back: backOptions(),
    })
  );
}

/** Try again once the prompt may be reachable. */
function retryOffline(): void {
  if (paneState === 'offline-not-found') void load(getSelection());
}

/**
 * The prompt was deleted or unshared elsewhere: drop its row and, when it is
 * the selected one, show the not-found state.
 */
export function handleItemGone(id: string): void {
  removeListItem(id);
  if (getSelection().ref !== id) return;
  cancelPending();
  showNotFound();
}

/** Reload the selected item after an action that may have changed it. */
export async function refreshPane(): Promise<void> {
  const { ref, kind } = getSelection();
  if (ref === null || !isValidRef(ref)) return;
  const token = cancelPending();
  try {
    const item = await fetchItem(ref);
    if (token !== paneToken) return;
    // An unchanged item keeps its DOM, so focus and scroll are left alone.
    if (currentItem && JSON.stringify(item) === JSON.stringify(currentItem)) return;
    if (kind === 'skill-summary') showSkill(item);
    else if (!isFullPrompt(item)) showNotFound();
    else {
      showPrompt(item);
      // The body just fetched is what the row now holds too, preview included,
      // so a copy from the row reads the saved text and not the old one.
      syncRowSummary(ref, item);
    }
  } catch (error) {
    if (token !== paneToken) return;
    if (error instanceof APIRequestError && error.status === 404) {
      if (kind === 'skill-summary') clearSelection();
      else handleItemGone(ref);
      return;
    }
    reportAppIssue('refreshPane', error, { promptId: ref }, 'warning');
    // The refresh cancelled a load, so nothing is on screen to keep.
    if (paneState === 'loading') showUnreachable(ref);
  }
}

/** The skill summary on screen, so a favourite toggle can refresh it. */
let currentSkillId: string | null = null;

/** Reflect a skill favourite stored from the pane or a row. */
export function setPaneSkillFavorite(id: string, favorite: boolean): void {
  if (currentSkillId !== id) return;
  const cached = promptCache[id];
  if (cached) cached.favorite = favorite;
  if (currentItem && String(currentItem.id) === id && currentItem.favorite !== favorite) {
    currentItem = { ...currentItem, favorite };
  }
  redraw();
}

/**
 * Follow a summary the list refetched after a save: the pane keeps the body
 * it already has, and takes everything the summary knows is newer.
 */
export function syncPaneSummary(id: string, summary: ItemResponse): void {
  if (!currentItem || String(currentItem.id) !== id) return;
  const merged = { ...currentItem } as Record<string, unknown>;
  for (const [key, value] of Object.entries(summary)) {
    // List responses deliberately omit the body. A summary must not erase the
    // full prompt already loaded in the pane.
    if (
      key === 'prompt' &&
      value === null &&
      'prompt' in currentItem &&
      typeof currentItem.prompt === 'string'
    )
      continue;
    if (value !== undefined) merged[key] = value;
  }
  currentItem = merged as unknown as ItemResponse;
  redraw();
}

/** Reflect a favourite toggle made from the pane. */
export function setPaneFavorite(id: string, favorite: boolean): void {
  if (!currentItem || String(currentItem.id) !== id) return;
  // The pane follows the list rather than a copy of its own: one store, so a
  // summary the list refetched (or dropped) is never overridden from here.
  const cached = promptCache[id];
  const source = cached ?? currentItem;
  source.favorite = favorite;
  currentItem = { ...currentItem, favorite };
  // A row taken out of the list (unfavourited in Favorites, then favourited
  // again) is not in the view any more; the pane follows the stored flag.
  if (!cached) removeIfOutsideView(id, favorite);
  // The pane holds at most one favourite control: the prompt's or the skill's.
  const control = pane()?.querySelector<HTMLElement>('.favorite-btn');
  if (control) setFavoriteState(control, favorite);
}

/** Leave a pane-only item that the current view would no longer list. */
function removeIfOutsideView(id: string, favorite: boolean): void {
  const { view, ref } = getSelection();
  // Only the Favorites view is decided by the flag; Skills and Shared with me
  // do not change membership with it.
  if (view !== 'favorites' || ref === null || String(ref) !== id) return;
  if (!favorite) removeListItem(id);
}

/** Called after each list render, with whether the view itself has no items. */
export function setPaneListEmpty(empty: boolean): void {
  listIsEmpty = empty;
  const { ref } = getSelection();
  if (ref === null) showNothingSelected();
  // On an offline direct link the cached list can arrive after the failed load.
  else if (paneState === 'offline-not-found' && promptCache[ref]) showUnreachable(ref);
}

function focusRow(ref: string): void {
  const list = document.getElementById('prompts-list');
  if (list) findRowLink(list, ref)?.focus({ preventScroll: true });
}

/**
 * Below `lg` the open prompt takes the whole screen (CSS keys on the body
 * attribute). The list keeps its scroll position for the way back.
 */
function updateLayout(change: SelectionChange): void {
  const { state, previous, trigger } = change;
  const isOpen = state.ref !== null && state.kind === 'prompt';
  const wasOpen = document.body.hasAttribute(OPEN_ATTRIBUTE);
  if (isOpen && !wasOpen) savedScrollY = trigger === 'initial' ? 0 : window.scrollY;
  document.body.toggleAttribute(OPEN_ATTRIBUTE, isOpen);
  if (isWideLayout()) return;

  if (isOpen) {
    window.scrollTo(0, 0);
  } else if (wasOpen) {
    if (previous.ref !== null) focusRow(previous.ref);
    window.scrollTo(0, savedScrollY);
  }
}

function onSelectionChange(change: SelectionChange): void {
  const { state, previous, trigger } = change;
  const unchanged = state.ref === previous.ref && state.kind === previous.kind;

  if (unchanged && trigger !== 'initial') {
    // Picking the row again retries a prompt that could not be loaded.
    if (paneState === 'offline-not-found' || paneState === 'load-error') {
      focusWhenReady = trigger === 'enter';
      void load(state);
      return;
    }
    if (trigger !== 'enter') return;
    // Enter right after Up/Down: load now instead of waiting, then focus.
    focusWhenReady = true;
    if (settleTimer !== null) {
      void load(state);
    } else if (paneState !== 'loading') {
      focusWhenReady = false;
      focusPaneHeading();
    }
    return;
  }

  cancelPending();
  values.clear();
  currentItem = null;
  focusWhenReady = false;
  refocusWhenReady = false;
  updateLayout(change);
  const container = pane();
  if (container) container.scrollTop = 0;

  if (state.ref === null) {
    showNothingSelected();
    return;
  }
  if (state.kind === 'skill-summary') {
    const item = promptCache[state.ref];
    if (item) showSkill(item);
    return;
  }
  // Enter moves into the pane; the full-screen pane always takes focus.
  focusWhenReady = trigger === 'enter' || (!isWideLayout() && trigger !== 'keyboard');
  if (!isValidRef(state.ref)) {
    showNotFound();
    return;
  }
  show('loading', createLoadingView(backOptions()));
  if (trigger === 'keyboard') {
    settleTimer = setTimeout(() => {
      settleTimer = null;
      void load(state);
    }, KEYBOARD_SETTLE_MS);
  } else {
    void load(state);
  }
}

/** Escape in the pane returns to the open row; full screen goes back. */
function onPaneKeydown(event: KeyboardEvent): void {
  // An open menu consumes Escape first (it calls preventDefault).
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  const { ref } = getSelection();
  if (ref === null) return;
  event.preventDefault();
  if (isWideLayout()) focusRow(ref);
  else goBack();
}

/** Redraw the current state, for example after a language change. */
function redraw(): void {
  if (paneState === 'ready' && currentItem && isFullPrompt(currentItem)) showPrompt(currentItem);
  else if (paneState === 'skill-summary' && currentItem) showSkill(currentItem);
  else if (paneState === 'nothing-selected') showNothingSelected();
  else if (paneState === 'not-found') showNotFound();
  else if (paneState === 'offline-not-found') showNotFound(true);
}

export function initReadingPane(): void {
  unsubscribe?.();
  unsubscribe = subscribeSelection(onSelectionChange);
  cancelPending();
  values.clear();
  currentItem = null;
  currentSkillId = null;
  listIsEmpty = false;
  document.body.removeAttribute(OPEN_ATTRIBUTE);
  // The pane restores the list position itself.
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  pane()?.addEventListener('keydown', onPaneKeydown);
  document.addEventListener('language-changed', redraw);
  window.addEventListener('online', retryOffline);
}
