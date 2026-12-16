/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * One press of a key runs one shortcut. The library's handler registers in
 * capture phase and the shared `?` help listens in bubble phase on the same
 * document; a handled press is stopped, so the help never sees it.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runLibraryShortcut, type LibraryShortcutActions } from '../keyboard-shortcuts';

function actions(overrides: Partial<LibraryShortcutActions> = {}): LibraryShortcutActions {
  return {
    focusSearch: vi.fn(),
    lastSelectedPromptId: () => 7,
    promptTitle: () => 'Seven',
    showVersionHistory: vi.fn(),
    showNewPromptForm: vi.fn(),
    saveEditor: vi.fn(),
    requestPromptEditorClose: vi.fn(),
    isConfirmingDiscard: () => false,
    isEditorOpen: () => false,
    hasOpenModal: () => false,
    notifySelectPromptFirst: vi.fn(),
    ...overrides,
  };
}

function press(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  document.body.innerHTML = '<input id="field" /><div id="prompt-editor"></div>';
});

describe('library keyboard shortcuts', () => {
  it('runs Alt+Shift+N once and keeps the press to itself', () => {
    const context = actions();
    const event = press({ key: 'N', code: 'KeyN', altKey: true, shiftKey: true });

    expect(runLibraryShortcut(event, context)).toBe(true);
    expect(context.showNewPromptForm).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('takes `/` for search outside a field and leaves it inside one', () => {
    const outside = actions();
    const page = press({ key: '/', code: 'Slash' });
    expect(runLibraryShortcut(page, outside)).toBe(true);
    expect(outside.focusSearch).toHaveBeenCalledTimes(1);
    expect(page.defaultPrevented).toBe(true);

    const inside = actions();
    const field = press({ key: '/', code: 'Slash' }, document.getElementById('field')!);
    expect(runLibraryShortcut(field, inside)).toBe(false);
    expect(inside.focusSearch).not.toHaveBeenCalled();
    expect(field.defaultPrevented).toBe(false);
  });

  it('leaves Escape in a text field to the field, which clears itself', () => {
    const context = actions();
    const field = press({ key: 'Escape' }, document.getElementById('field')!);

    expect(runLibraryShortcut(field, context)).toBe(false);
    // Not claimed, so the search box's own handler still runs.
    expect(field.defaultPrevented).toBe(false);
    expect(context.requestPromptEditorClose).not.toHaveBeenCalled();
  });

  it('leaves a press another handler already took alone', () => {
    const context = actions();
    const event = press({ key: 'N', code: 'KeyN', altKey: true, shiftKey: true });
    event.preventDefault();

    expect(runLibraryShortcut(event, context)).toBe(false);
    expect(context.showNewPromptForm).not.toHaveBeenCalled();
  });

  it('does not take ordinary keys, so `?` still reaches the help', () => {
    const context = actions();
    const event = press({ key: '?', code: 'Slash', shiftKey: true });

    expect(runLibraryShortcut(event, context)).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });

  it('saves the open editor with Ctrl/Cmd+S and keeps the press to itself', () => {
    const context = actions({ isEditorOpen: () => true });
    const event = press({ key: 's', code: 'KeyS', ctrlKey: true });

    expect(runLibraryShortcut(event, context)).toBe(true);
    expect(context.saveEditor).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);

    const meta = actions({ isEditorOpen: () => true });
    expect(
      runLibraryShortcut(
        press({ key: 'S', code: 'KeyS', metaKey: true }, document.getElementById('field')!),
        meta
      )
    ).toBe(true);
    expect(meta.saveEditor).toHaveBeenCalledTimes(1);
  });

  it('consumes Ctrl/Cmd+S during discard confirmation without saving or invoking the browser', () => {
    const context = actions({ isConfirmingDiscard: () => true, isEditorOpen: () => true });
    for (const init of [
      { key: 's', code: 'KeyS', ctrlKey: true },
      { key: 'S', code: 'KeyS', metaKey: true },
    ]) {
      const event = press(init, document.getElementById('field')!);
      expect(runLibraryShortcut(event, context)).toBe(true);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(context.saveEditor).not.toHaveBeenCalled();
  });

  it('blocks Ctrl/Cmd+S while another modal is open', () => {
    const context = actions({ isEditorOpen: () => true, hasOpenModal: () => true });
    const event = press({ key: 's', code: 'KeyS', ctrlKey: true });

    expect(runLibraryShortcut(event, context)).toBe(true);
    expect(context.saveEditor).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('blocks Ctrl/Cmd+S when the event originates inside an overlay', () => {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'menu');
    document.body.appendChild(overlay);
    const context = actions({
      isEditorOpen: () => true,
      isOverlayTarget: (target) => target === overlay,
    });
    const event = press({ key: 's', code: 'KeyS', ctrlKey: true }, overlay);

    expect(runLibraryShortcut(event, context)).toBe(true);
    expect(context.saveEditor).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('does not save when the editor is closed', () => {
    const context = actions();
    expect(runLibraryShortcut(press({ key: 's', code: 'KeyS', ctrlKey: true }), context)).toBe(
      false
    );
    expect(context.saveEditor).not.toHaveBeenCalled();
  });

  it('keeps other library shortcuts inactive while the editor is open', () => {
    const context = actions({ isEditorOpen: () => true });
    expect(runLibraryShortcut(press({ key: '/', code: 'Slash' }), context)).toBe(false);
    // Escape still closes the editor.
    expect(runLibraryShortcut(press({ key: 'Escape' }), context)).toBe(true);
    expect(context.requestPromptEditorClose).toHaveBeenCalledTimes(1);
  });

  it('opens the version history of the selected prompt, or says to pick one', () => {
    const selected = actions();
    runLibraryShortcut(press({ key: 'H', code: 'KeyH', altKey: true, shiftKey: true }), selected);
    expect(selected.showVersionHistory).toHaveBeenCalledWith(7, 'Seven');

    const none = actions({ lastSelectedPromptId: () => null });
    runLibraryShortcut(press({ key: 'H', code: 'KeyH', altKey: true, shiftKey: true }), none);
    expect(none.showVersionHistory).not.toHaveBeenCalled();
    expect(none.notifySelectPromptFirst).toHaveBeenCalledTimes(1);
  });
});
