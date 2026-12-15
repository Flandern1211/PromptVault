/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Connects the library list and the reading pane to the editor, the dialogs,
 * the skill view and the bulk actions (014-library-reading-pane).
 */

import { createShareModal } from '@/components/share-modal';
import { initFiltersToolbar } from './filters-toolbar';
import { openSkillDetail } from '@/skills/skill-detail';
import { isSkillItem, type SkillDetail } from '@/skills/skill-api';
import type { ItemResponse, PromptResponse, PromptSummary } from '@/types';
import { setupScrollIndicators } from '@/utils/dom';
import { clearSelection, getSelection, initSelection } from './library-selection';
import { findRowLink, handleListClick, setItemActionHandlers } from './list-row';
import type { LibraryView } from './library-view';
import { loadCategories, loadTags } from './prompt-filters';
import { currentLibraryView } from './library-view';
import {
  copyPromptWithVersion,
  deletePrompt,
  editPrompt,
  setPromptEditorRefreshCallbacks,
  restoreListItem,
  setFavorite,
} from './prompt-crud';
import {
  loadPrompts,
  promptCache,
  setEditorClosedCallback,
  setListRenderedCallback,
  setPaginationControlsVisible,
  updateListItem,
} from './prompt-list';
import {
  currentPaneItem,
  handleItemGone,
  copyRowPrompt,
  initReadingPane,
  setPaneSkillFavorite,
  refreshPane,
  setPaneFavorite,
  setPaneListEmpty,
} from './reading-pane';
import { loadAvailableTags } from './tag-autocomplete';
import { setVersionRefreshCallbacks, showVersionHistoryModal } from './versions';

/** Reload the list and the open prompt after something changed. */
export async function reloadListAndPane(): Promise<void> {
  await Promise.all([loadPrompts(), refreshPane()]);
}

function refreshAfterSkillChange(): void {
  void reloadListAndPane();
  void loadTags();
  void loadCategories();
}

/**
 * Open a skill's detail view. The selection and the address stay as they are;
 * closing returns focus to the skill's row.
 */
export function openSkill(id: number, initial?: SkillDetail): void {
  openSkillDetail(id, {
    ...(initial ? { initial } : {}),
    onChanged: refreshAfterSkillChange,
    onClose: () => {
      const list = document.getElementById('prompts-list');
      const active = document.activeElement;
      // The view restores focus itself unless the row was re-rendered meanwhile.
      if (list && (!active || active === document.body)) findRowLink(list, String(id))?.focus();
    },
  });
}

// A share modal targets a single prompt, so a fresh instance is built per open
// (and the previous one detached) rather than reused as a singleton.
let shareModal: ReturnType<typeof createShareModal> | null = null;

function openShareModal(prompt: PromptResponse): void {
  shareModal?.element.remove();
  shareModal = createShareModal(prompt, { onClose: () => void refreshPane() });
  document.body.appendChild(shareModal.element);
  shareModal.open();
}

/**
 * Favourite from a row or the prompt pane. Skills store the flag in their own
 * metadata; prompts use their favourite endpoint. Both go through one queue
 * per item, so a quick second click cannot overtake the first.
 */
const favoriteVersions = new Map<string, number>();

function toggleItemFavorite(
  kind: 'prompt' | 'skill',
  item: ItemResponse,
  next: boolean
): Promise<boolean | null> {
  const id = String(item.id);
  const versionKey = `${kind}:${id}`;
  const version = (favoriteVersions.get(versionKey) ?? 0) + 1;
  favoriteVersions.set(versionKey, version);
  const isLatest = (): boolean => favoriteVersions.get(versionKey) === version;
  const before = Boolean(item.favorite);
  // The star follows the click before the request leaves. An older queued
  // response must not paint over a newer click's optimistic state.
  const paint = (favorite: boolean): void => {
    if (!isLatest()) return;
    item.favorite = favorite;
    if (kind === 'skill') setPaneSkillFavorite(id, favorite);
    else setPaneFavorite(id, favorite);
    // The pane can hold a different object from the list cache after a summary
    // merge. Always synchronize its star with the value the queue painted.
    const paneItem = currentPaneItem();
    if (paneItem && String(paneItem.id) === id && paneItem.favorite !== favorite) {
      if (kind === 'skill') setPaneSkillFavorite(id, favorite);
      else setPaneFavorite(id, favorite);
    }
    updateListItem(id, { favorite });
  };
  paint(next);
  return setFavorite(id, kind, paint, { before, target: next }).then((stored) => {
    if (stored === null || !isLatest()) return stored;
    // Taken out of the Favorites view while the first click was in flight,
    // then favourited again: put the row back. Only a view that filters on
    // the flag does this; elsewhere a missing row is the page's own doing.
    const favoritesView = currentLibraryView() === 'favorites';
    if (stored && favoritesView && !promptCache[id] && !isSkillItem(item)) {
      restoreListItem(item as PromptSummary);
    }
    return stored;
  });
}

/** Wire the cross-module callbacks. Call once, before anything runs. */
export function wireLibraryCallbacks(): void {
  setItemActionHandlers({
    onEdit: (id) => void editPrompt(id),
    onDelete: (id) => void deletePrompt(id),
    onToggleFavorite: (item) =>
      toggleItemFavorite(isSkillItem(item) ? 'skill' : 'prompt', item, !item.favorite),
    onShowHistory: (id, title) => showVersionHistoryModal(id, title),
    onFavoriteToggle: (kind, id, next) => {
      // The reading pane holds the full item even when the page it was
      // deep-linked from never loaded its row; borrow it rather than refuse.
      const onScreen = currentPaneItem();
      const item =
        promptCache[id] ?? (onScreen && String(onScreen.id) === id ? onScreen : undefined);
      return item ? toggleItemFavorite(kind, item, next) : Promise.resolve(null);
    },
    onCopyWithVersion: (id, values) => void copyPromptWithVersion(id, values),
    onCopy: (id, kind) => copyRowPrompt(id, kind),
    onShare: openShareModal,
    onOpenSkill: (id) => openSkill(id),
  });

  setPromptEditorRefreshCallbacks({
    loadPrompts: reloadListAndPane,
    loadTags,
    setPaginationControlsVisible,
    onDeleted: (ids) => {
      const open = getSelection().ref;
      if (open !== null && ids.includes(open)) clearSelection();
    },
    onItemGone: handleItemGone,
    onItemChanged: () => void refreshPane(),
  });

  // FR-011: after the editor or History, the pane shows the current prompt.
  setEditorClosedCallback(() => void refreshPane());

  setVersionRefreshCallbacks({
    onClosed: () => void refreshPane(),
    loadPrompts: reloadListAndPane,
    loadAvailableTags,
    loadTags,
  });
}

const TOOLBAR_LIST_IDS = ['categories-list-mobile', 'tags-list-mobile'];

/** Set up the selection, the pane and the list for the view on screen. */
export function initLibraryPane(view: LibraryView): void {
  initSelection(view);
  initReadingPane();
  setListRenderedCallback(setPaneListEmpty);
  // The toolbar moves the wrapped lists, so they must be wrapped first.
  for (const list of TOOLBAR_LIST_IDS) setupScrollIndicators(document.getElementById(list));
  initFiltersToolbar();
  document.getElementById('prompts-list')?.addEventListener('click', handleListClick);
}
