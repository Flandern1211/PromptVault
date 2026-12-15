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
import type { SkillDetail } from '@/skills/skill-api';
import type { PromptResponse } from '@/types';
import { clearSelection, getSelection, initSelection } from './library-selection';
import { findRowLink, handleListClick, setItemActionHandlers } from './list-row';
import type { LibraryView } from './library-view';
import { loadCategories, loadTags } from './prompt-filters';
import {
  copyPromptWithVersion,
  deletePrompt,
  editPrompt,
  setPromptEditorRefreshCallbacks,
  toggleFavorite,
} from './prompt-crud';
import {
  loadPrompts,
  setEditorClosedCallback,
  setListRenderedCallback,
  updateListItem,
} from './prompt-list';
import {
  focusPaneHeading,
  handleItemGone,
  initReadingPane,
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
    closeOnBack: true,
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
  shareModal = createShareModal(prompt, { closeOnBack: true, onClose: () => void refreshPane() });
  document.body.appendChild(shareModal.element);
  shareModal.open();
}

/** Wire the cross-module callbacks. Call once, before anything runs. */
export function wireLibraryCallbacks(): void {
  setItemActionHandlers({
    onEdit: (id) => void editPrompt(id),
    onDelete: (id) => void deletePrompt(id),
    onToggleFavorite: (prompt) => {
      const id = String(prompt.id);
      void toggleFavorite(id, Boolean(prompt.favorite), (favorite) => {
        setPaneFavorite(id, favorite);
        updateListItem(id, { favorite });
      });
    },
    onShowHistory: (id, title) => showVersionHistoryModal(id, title),
    onCopyWithVersion: (id, values) => void copyPromptWithVersion(id, values),
    onShare: openShareModal,
    onOpenSkill: (id) => openSkill(id),
  });

  setPromptEditorRefreshCallbacks({
    loadPrompts: reloadListAndPane,
    loadTags,
    onDeleted: (ids) => {
      const open = getSelection().ref;
      if (open !== null && ids.includes(open)) clearSelection();
    },
    onItemGone: handleItemGone,
    onItemChanged: () => void refreshPane(),
  });

  // FR-011: after the editor or History, the pane shows the current prompt.
  setEditorClosedCallback(() => {
    if (getSelection().ref === null) document.getElementById('new-menu-btn')?.focus();
    else {
      void refreshPane().then(() => {
        if (document.activeElement === document.body) focusPaneHeading();
      });
    }
  });

  setVersionRefreshCallbacks({
    onClosed: () => void refreshPane(),
    loadPrompts: reloadListAndPane,
    loadAvailableTags,
    loadTags,
  });
}

/** Set up the selection, the pane and the list for the view on screen. */
export function initLibraryPane(view: LibraryView): void {
  initSelection(view);
  initReadingPane();
  setListRenderedCallback(setPaneListEmpty);
  initFiltersToolbar();
  document.getElementById('prompts-list')?.addEventListener('click', handleListClick);
}
