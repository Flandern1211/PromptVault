/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Connects the library list and the reading pane to the editor, the dialogs
 * and the bulk actions (014-library-reading-pane).
 */

import { initFiltersToolbar } from './filters-toolbar';
import { clearSelection, getSelection, initSelection } from './library-selection';
import { handleListClick, setItemActionHandlers } from './list-row';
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
  setHistoryRestoredCallback,
  setSkillChangedCallback,
} from './reading-pane';
import { loadAvailableTags } from './tag-autocomplete';

/** Reload the list and the open prompt after something changed. */
export async function reloadListAndPane(): Promise<void> {
  await Promise.all([loadPrompts(), refreshPane()]);
}

/** Reload the list, tags and categories after a skill changed in the pane. */
function refreshAfterSkillChange(): void {
  void loadPrompts();
  void loadTags();
  void loadCategories();
}

/** Wire the cross-module callbacks. Call once, before anything runs. */
export function wireLibraryCallbacks(): void {
  setItemActionHandlers({
    onEdit: (id) => void editPrompt(id),
    onDelete: (id, kind) => void deletePrompt(id, kind),
    onToggleFavorite: (prompt) => {
      const id = String(prompt.id);
      void toggleFavorite(id, Boolean(prompt.favorite), (favorite) => {
        setPaneFavorite(id, favorite);
        updateListItem(id, { favorite });
      });
    },
    onCopyWithVersion: (id, values) => void copyPromptWithVersion(id, values),
  });
  setSkillChangedCallback(refreshAfterSkillChange);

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

  setHistoryRestoredCallback(() => {
    void reloadListAndPane();
    void loadAvailableTags();
    void loadTags();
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
