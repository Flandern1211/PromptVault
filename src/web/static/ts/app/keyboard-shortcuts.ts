/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * The library's keyboard shortcuts, in the order they are checked.
 *
 * `?` is not among them: `global-shortcuts.ts` owns it and opens the help.
 * The page registers this handler in capture phase and stops the press once
 * it is handled, so the help handler (bubble phase, same document) never sees
 * a key the library already took: one press, one action.
 */

export interface LibraryShortcutActions {
  focusSearch: () => void;
  /** Null when nothing is selected. */
  lastSelectedPromptId: () => number | null;
  promptTitle: (id: string) => string | null;
  showVersionHistory: (id: number, title: string) => void;
  showNewPromptForm: () => void;
  saveEditor: () => void;
  requestPromptEditorClose: () => void;
  isConfirmingDiscard: () => boolean;
  isEditorOpen: () => boolean;
  /** True while any modal, menu, autocomplete or popover owns the interaction. */
  hasOpenModal: () => boolean;
  /** True when the key event originated inside one of those overlays. */
  isOverlayTarget?: (target: EventTarget | null) => boolean;
  notifySelectPromptFirst: () => void;
}

interface ShortcutContext {
  event: KeyboardEvent;
  actions: LibraryShortcutActions;
}

/** Text fields and editable regions keep their own keys. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(
    el &&
    (el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable)
  );
}

/** `/` or Ctrl/Cmd + K outside a text field: focus the search box. */
function focusSearchShortcut({ event, actions }: ShortcutContext): boolean {
  if (isTypingTarget(event.target)) return false;
  const isSlash = event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey;
  const isCmdK =
    (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k';
  if (!isSlash && !isCmdK) return false;
  actions.focusSearch();
  return true;
}

/** Ctrl/Cmd+S: submit the open prompt editor. */
function saveEditorShortcut({ event, actions }: ShortcutContext): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 's') {
    return false;
  }
  if (!actions.isEditorOpen()) return false;
  if (actions.isOverlayTarget?.(event.target) || actions.hasOpenModal()) return true;
  actions.saveEditor();
  return true;
}

/** Alt+Shift+H: the version history of the last selected prompt. */
function historyShortcut({ event, actions }: ShortcutContext): boolean {
  if (!(event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey)) return false;
  // `event.code` is used because Option/Alt changes `event.key` on macOS.
  if (event.code !== 'KeyH') return false;
  const id = actions.lastSelectedPromptId();
  if (id === null) {
    actions.notifySelectPromptFirst();
    return true;
  }
  actions.showVersionHistory(id, actions.promptTitle(String(id)) ?? '');
  return true;
}

/** Alt+Shift+N: a new prompt. */
function newPromptShortcut({ event, actions }: ShortcutContext): boolean {
  if (!(event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey)) return false;
  if (event.code !== 'KeyN') return false;
  actions.showNewPromptForm();
  return true;
}

/** Escape: close the topmost modal, else the editor. */
function escapeShortcut({ event, actions }: ShortcutContext): boolean {
  if (event.key !== 'Escape') return false;
  const versionHistoryModal = document.getElementById('version-history-modal');
  const promptEditor = document.getElementById('prompt-editor');
  if (versionHistoryModal && !versionHistoryModal.classList.contains('hidden')) {
    history.back();
  } else if (promptEditor && !promptEditor.classList.contains('hidden')) {
    actions.requestPromptEditorClose();
  }
  return true;
}

const SHORTCUTS = [focusSearchShortcut, historyShortcut, newPromptShortcut, escapeShortcut];

/**
 * Run the first shortcut that fits the press, and keep the press to it.
 * Returns whether it was handled.
 */
/** Keys only an input owns: typing inside a text field is never a shortcut. */
const INPUT_OWNED_KEYS = new Set(['Enter', ' ', 'Escape', 'Tab', 'Backspace', 'Delete', '/', '?']);

export function runLibraryShortcut(event: KeyboardEvent, actions: LibraryShortcutActions): boolean {
  const savePress =
    (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's';
  // Escape in the search box clears it; Enter and Space press the button under
  // focus. The editor itself already keeps every key but Escape.
  if (isTypingTarget(event.target) && INPUT_OWNED_KEYS.has(event.key) && !savePress) return false;
  // Another handler already took this press.
  if (event.defaultPrevented) return false;
  if (actions.isConfirmingDiscard()) {
    // While the discard dialog owns input, Ctrl/Cmd+S must not reach the
    // browser's own Save Page action, even if focus sits in a field.
    if (savePress) {
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    return false;
  }
  // Save is the one non-Escape shortcut the modal editor owns.
  if (saveEditorShortcut({ event, actions })) {
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  // The editor is modal: only Escape may reach the shortcut layer.
  if (actions.isEditorOpen() && event.key !== 'Escape') return false;
  for (const shortcut of SHORTCUTS) {
    if (shortcut({ event, actions })) {
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
  }
  return false;
}
