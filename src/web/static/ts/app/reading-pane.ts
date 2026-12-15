/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * The reading pane (014-library-reading-pane): follows the selection, loads
 * the prompt or skill (#155) through the access-checked API and shows one of
 * the pane states.
 *
 * Every load carries a token; a response whose token is no longer current is
 * dropped, so the pane always shows the latest selection (FR-014).
 */

import type { ItemResponse, PromptResponse } from '@/types';
import type { PaneState, SelectionChange, SelectionState } from '@/types/library-selection';
import { APIRequestError, apiGet } from '@/utils/api';
import { createSharingPanel } from '@/components/sharing-panel';
import { t } from '@/utils/i18n';
import { substitutePlaceholders } from '@/utils/placeholders';
import { getSkill, isSkillItem, updateSkill, type SkillDetail } from '@/skills/skill-api';
import { openSkillEditForm } from '@/skills/skill-detail';
import { openSkillReplaceDialog } from '@/skills/skill-import';
import { showNotification } from '@/utils/notifications';
import {
  announceSelection,
  clearSelection,
  getHistoryVersion,
  getSelection,
  goBack,
  isValidRef,
  rowTitle,
  setHistoryAddress,
  subscribeSelection,
} from './library-selection';
import {
  createVisibilityBadge,
  findRowLink,
  getItemActionHandlers,
  isWideLayout,
  itemPermissions,
} from './list-row';
import {
  createLoadingView,
  createMessageView,
  createPromptView,
  setFavoriteState,
  type PromptViewHandlers,
} from './pane-views';
import {
  createRenderedLoader,
  fillPromptContent,
  readStoredDisplay,
  storeDisplay,
  type PromptDisplay,
} from './prompt-display';
import { createSkillView, type SkillViewHandlers } from './skill-pane-view';
import { copyPromptText } from './prompt-crud';
import { promptCache, removeListItem, updateListItem } from './prompt-list';
import { reportAppIssue } from './shared';
import { createHistoryView } from './versions';

/** Quiet time before loading a prompt reached with Up or Down (research R5). */
export const KEYBOARD_SETTLE_MS = 120;

const PANE_ID = 'reading-pane';
const OPEN_ATTRIBUTE = 'data-pane-open';

let paneState: PaneState = 'nothing-selected';
let paneToken = 0;
let controller: AbortController | null = null;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let currentItem: ItemResponse | null = null;
let showingSharing = false;
let historyController: AbortController | null = null;
let onHistoryRestored: (() => void) | undefined;
let onSkillChanged: (() => void) | undefined;

/** Raw or rendered prompt text (#57), and the renderings fetched so far. */
let display: PromptDisplay = 'raw';
const rendered = createRenderedLoader((prompt, html) => {
  if (currentItem !== prompt || display !== 'rendered' || paneState !== 'ready') return;
  const host = pane()?.querySelector<HTMLElement>('.pane-content-host');
  if (host) fillPromptContent(host, prompt.prompt, values, 'rendered', html);
});

/** Values typed into the placeholder fields. Cleared on every selection change. */
const values = new Map<string, string>();
let focusWhenReady = false;
/** Focus was in the pane when a loading view replaced it. */
let refocusWhenReady = false;
let listIsEmpty = false;
let savedScrollY = 0;
let unsubscribe: (() => void) | null = null;

export function setHistoryRestoredCallback(callback: () => void): void {
  onHistoryRestored = callback;
}

/** Called after a skill was edited or its files replaced from the pane. */
export function setSkillChangedCallback(callback: () => void): void {
  onSkillChanged = callback;
}

function setDisplay(prompt: PromptResponse, value: PromptDisplay): void {
  display = value;
  storeDisplay(value);
  // Choosing Rendered again retries a rendering that failed.
  if (value === 'rendered') rendered.retry(prompt);
  showPrompt(prompt);
  // Safari does not focus a clicked button: keep focus on the toggle.
  pane()?.querySelector<HTMLElement>(`[data-pane-focus="display-${value}"]`)?.focus();
}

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
  historyController?.abort();
  historyController = null;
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
    onCopy: () => copyPromptText(substitutePlaceholders(prompt.prompt, values), id),
    onToggleFavorite: () => actions()?.onToggleFavorite(prompt),
    onEdit: () => actions()?.onEdit(id),
    onCopyWithVersion: () => actions()?.onCopyWithVersion(id, new Map(values)),
    onTabChange: switchPromptTab,
    onSharing: () => {
      if (showingSharing) return;
      setHistoryAddress(null);
      showingSharing = true;
      showPrompt(prompt);
    },
    onDelete: () => actions()?.onDelete(id),
    onDisplayChange: (value) => setDisplay(prompt, value),
  };
}

function skillChanged(updated: SkillDetail): void {
  if (currentItem && String(currentItem.id) === String(updated.id)) showSkill(updated);
  onSkillChanged?.();
}

function skillHandlers(skill: SkillDetail): SkillViewHandlers {
  const id = String(skill.id);
  return {
    onBack: goBack,
    onCopy: () => copyPromptText(skill.skill_md, id),
    onToggleFavorite: () => {
      const previous = Boolean(skill.favorite);
      const apply = (favorite: boolean): void => {
        skill.favorite = favorite;
        setPaneFavorite(id, favorite);
        updateListItem(id, { favorite });
      };
      apply(!previous);
      updateSkill(skill.id, { favorite: !previous }).catch((error: unknown) => {
        apply(previous);
        reportAppIssue('toggleSkillFavorite', error, { promptId: id }, 'warning');
        showNotification(t('messages.error'), 'error');
      });
    },
    onEdit: () => openSkillEditForm(skill, skillChanged),
    onReplace: () => openSkillReplaceDialog(skill.id, skillChanged, true),
    onDelete: () => getItemActionHandlers()?.onDelete(id, 'skill'),
  };
}

export function switchPromptTab(history: boolean): void {
  if (!currentItem || isSkillItem(currentItem)) return;
  if (!showingSharing && (getHistoryVersion() !== null) === history) return;
  showingSharing = false;
  setHistoryAddress(history ? '' : null);
  updatePromptTab();
  pane()?.querySelector<HTMLElement>('[aria-current="page"][data-pane-focus]')?.focus();
}

function updatePromptTab(): void {
  if (!currentItem || isSkillItem(currentItem)) return;
  const wasHistory = historyController !== null;
  showPrompt(currentItem);
  if (wasHistory && !historyController) void refreshPane();
}

function sharingView(prompt: PromptResponse): HTMLElement {
  const section = document.createElement('section');
  section.setAttribute('aria-label', t('sharing.tab'));
  if (itemPermissions(prompt).isOwner) {
    section.append(
      createSharingPanel(prompt, (changes) => {
        if (
          Object.entries(changes).every(
            ([key, value]) => prompt[key as keyof PromptResponse] === value
          )
        )
          return;
        const id = String(prompt.id);
        updateListItem(id, changes);
        Object.assign(prompt, changes);
        if (currentItem && !isSkillItem(currentItem) && currentItem.id === prompt.id) {
          Object.assign(currentItem, changes);
          pane()
            ?.querySelector('.visibility-badge')
            ?.replaceWith(createVisibilityBadge(currentItem));
        }
      })
    );
  } else {
    const summary = document.createElement('p');
    summary.className = 'text-sm text-gray-700 dark:text-gray-200';
    const owner = prompt.owner_name
      ? t('library.pane.owner', { name: prompt.owner_name, interpolation: { escapeValue: false } })
      : '';
    const permission = t(
      prompt.permission === 'edit' ? 'sharing.permission.edit' : 'sharing.permission.read'
    );
    summary.textContent = [owner, permission].filter(Boolean).join(' · ');
    section.append(summary);
  }
  return section;
}

function showPrompt(prompt: PromptResponse): void {
  currentItem = prompt;
  const versionId = getHistoryVersion();
  const controller = versionId === null ? null : new AbortController();
  const content =
    controller && versionId !== null
      ? createHistoryView({
          promptId: prompt.id,
          canEdit: itemPermissions(prompt).canEdit,
          versionId,
          signal: controller.signal,
          onSelect: setHistoryAddress,
          onRestored: () => onHistoryRestored?.(),
        })
      : undefined;
  const secondaryView = content
    ? { tab: 'history' as const, content }
    : showingSharing && prompt.share_count !== undefined
      ? { tab: 'sharing' as const, content: sharingView(prompt) }
      : undefined;
  const renderedHtml = display === 'rendered' ? rendered.get(prompt) : null;
  show(
    'ready',
    createPromptView(prompt, values, viewTitle(), promptHandlers(prompt), {
      ...(secondaryView ? { secondaryView } : {}),
      display,
      renderedHtml,
    })
  );
  historyController = controller;
  if (!secondaryView && display === 'rendered' && renderedHtml === null) rendered.request(prompt);
}

function showSkill(skill: SkillDetail): void {
  currentItem = skill;
  show('skill', createSkillView(skill, viewTitle(), skillHandlers(skill)));
}

function cancelPending(): number {
  if (settleTimer !== null) clearTimeout(settleTimer);
  settleTimer = null;
  controller?.abort();
  controller = null;
  return ++paneToken;
}

/**
 * The selected item; for a skill, its detail with the instructions and files.
 * The Skills view lists only skills, so a prompt there is not found.
 */
async function fetchItem(ref: string): Promise<PromptResponse | SkillDetail | null> {
  controller = new AbortController();
  const { signal } = controller;
  const item = await apiGet<ItemResponse>(`/api/prompts/${ref}`, { signal });
  if (!isSkillItem(item)) return getSelection().view === 'skills' ? null : item;
  return getSkill(item.id, { signal });
}

function showItem(item: PromptResponse | SkillDetail): void {
  if (isSkillItem(item)) showSkill(item);
  else showPrompt(item);
}

/** Load the selected prompt or skill. */
async function load(selection: SelectionState): Promise<void> {
  const ref = selection.ref;
  if (ref === null) return;
  const token = cancelPending();
  try {
    const item = await fetchItem(ref);
    if (token !== paneToken) return;
    if (item === null) {
      showNotFound();
      return;
    }
    showItem(item);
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
  const cached = promptCache[ref];
  if (cached && !isSkillItem(cached)) showPrompt(cached);
  else if (!navigator.onLine) showNotFound(true);
  else showLoadError();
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
  const { ref } = getSelection();
  if (ref === null || !isValidRef(ref)) return;
  const token = cancelPending();
  try {
    const item = await fetchItem(ref);
    if (token !== paneToken) return;
    // An unchanged item keeps its DOM, so focus and scroll are left alone.
    if (currentItem && JSON.stringify(item) === JSON.stringify(currentItem)) return;
    if (item === null) showNotFound();
    else showItem(item);
  } catch (error) {
    if (token !== paneToken) return;
    if (error instanceof APIRequestError && error.status === 404) {
      handleItemGone(ref);
      return;
    }
    reportAppIssue('refreshPane', error, { promptId: ref }, 'warning');
    // The refresh cancelled a load, so nothing is on screen to keep.
    if (paneState === 'loading') showUnreachable(ref);
  }
}

/** Reflect a favourite toggle made from the pane. */
export function setPaneFavorite(id: string, favorite: boolean): void {
  if (!currentItem || String(currentItem.id) !== id) return;
  currentItem.favorite = favorite;
  const control = pane()?.querySelector<HTMLElement>('.favorite-btn');
  if (control) setFavoriteState(control, favorite);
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
    if (trigger === 'history' || (historyController && getHistoryVersion() === null)) {
      showingSharing = false;
      updatePromptTab();
    }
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
  rendered.abort();
  values.clear();
  showingSharing = false;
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
  if (paneState === 'ready' && currentItem && !isSkillItem(currentItem)) showPrompt(currentItem);
  else if (paneState === 'skill' && currentItem && isSkillItem(currentItem))
    showSkill(currentItem as SkillDetail);
  else if (paneState === 'nothing-selected') showNothingSelected();
  else if (paneState === 'not-found') showNotFound();
  else if (paneState === 'offline-not-found') showNotFound(true);
  else if (paneState === 'load-error') showLoadError();
}

export function initReadingPane(): void {
  unsubscribe?.();
  historyController?.abort();
  historyController = null;
  unsubscribe = subscribeSelection(onSelectionChange);
  cancelPending();
  rendered.reset();
  display = readStoredDisplay();
  values.clear();
  showingSharing = false;
  currentItem = null;
  listIsEmpty = false;
  document.body.removeAttribute(OPEN_ATTRIBUTE);
  // The pane restores the list position itself.
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  pane()?.addEventListener('keydown', onPaneKeydown);
  document.addEventListener('language-changed', redraw);
  window.addEventListener('online', retryOffline);
}
