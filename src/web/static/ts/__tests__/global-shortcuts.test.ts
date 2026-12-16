/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * One press of a key runs one shortcut. The library's handler listens in
 * capture phase and keeps every key it handles; the `?` help here listens in
 * bubble phase on the same document, so it must only act on what is left.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createModal } from '@components';

vi.mock('@components', () => ({ createModal: vi.fn() }));
vi.mock('@/utils/i18n', () => ({ t: vi.fn((key: string) => key) }));
vi.mock('@/utils/button-keyboard-activation', () => ({
  initButtonKeyboardActivation: vi.fn(),
}));
vi.mock('@/utils/safe-html', () => ({ html: () => '' }));

const { runLibraryShortcut } = await import('../app/keyboard-shortcuts');
await import('../global-shortcuts');

function libraryActions() {
  return {
    focusSearch: vi.fn(),
    lastSelectedPromptId: () => null,
    promptTitle: () => null,
    showVersionHistory: vi.fn(),
    showNewPromptForm: vi.fn(),
    saveEditor: vi.fn(),
    requestPromptEditorClose: vi.fn(),
    isConfirmingDiscard: () => false,
    isEditorOpen: () => false,
    hasOpenModal: () => false,
    notifySelectPromptFirst: vi.fn(),
  };
}

/** Count the help requests the `?` handler raises for one press. */
function helpRequestsFor(init: KeyboardEventInit, libraryTakesIt: boolean): number {
  let raised = 0;
  const onHelp = (): void => {
    raised += 1;
  };
  const onKeydown = (event: KeyboardEvent): void => {
    if (libraryTakesIt) runLibraryShortcut(event, libraryActions());
  };
  document.addEventListener('promptvault:open-keyboard-help', onHelp);
  document.addEventListener('keydown', onKeydown, true);
  try {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    );
  } finally {
    document.removeEventListener('promptvault:open-keyboard-help', onHelp);
    document.removeEventListener('keydown', onKeydown, true);
  }
  return raised;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('the `?` help beside the library shortcuts', () => {
  it('opens the help once for a `?` typed in the page', () => {
    // Nothing else offers the help, so the fallback modal is built.
    vi.mocked(createModal).mockReturnValue({
      element: document.createElement('div'),
      open: vi.fn(),
      close: vi.fn(),
    });
    expect(helpRequestsFor({ key: '?', code: 'Slash', shiftKey: true }, true)).toBe(1);
    // One press, one modal: the help is not opened twice.
    expect(createModal).toHaveBeenCalledTimes(1);
  });

  it('does not open for a press the library already handled', () => {
    // A key the library takes is stopped, so the help never sees it.
    expect(helpRequestsFor({ key: '/', code: 'Slash' }, true)).toBe(0);
  });
});
