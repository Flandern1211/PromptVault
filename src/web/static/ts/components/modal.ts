/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { ModalProps } from './types';
import { createButton } from './button';
import { createFocusTrap } from '@/utils/keyboard-nav';
import { holdEditorBackground } from '@/app/editor-panel';

/**
 * A dialog over the editor shares the editor's hold, and with it the whole
 * background: the editor itself never gives up what it froze until it closes.
 */
function markDialogBackground(makeInert: () => void, releasePage: () => void): () => void {
  const leaveEditor = holdEditorBackground();
  let released = false;
  // False when the editor was not open: then the modal closes normally.
  if (!leaveEditor) {
    makeInert();
    return () => {
      if (released) return;
      released = true;
      releasePage();
    };
  }
  return () => {
    if (released) return;
    released = true;
    leaveEditor();
  };
}

/**
 * Keeps the page inert for a dialog built inline (not through `createModal`)
 * that was opened from the editor, whose background would otherwise leave it
 * unreachable. Returns the release to call when the dialog closes.
 */
export function holdDialogBackground(overlay: HTMLElement): () => void {
  return markDialogBackground(() => markPageInert(overlay, []), unmarkPageInert);
}

/** Regions that stay interactive while a dialog is open. */
const LIVE_REGIONS_SELECTOR = '[role="dialog"], #prompt-editor, #toast-container, .toast';
let openDialogs = 0;
let pageWasInert: boolean | null = null;
const pageRegions = new Set<HTMLElement>();

/**
 * A dialog opened from the editor sits in a region the editor made inert, so
 * it gets the page back for itself: everything except the dialog, other
 * dialogs, the editor and its own requested regions stops taking interaction.
 */
function markPageInert(overlay: HTMLElement, extra: HTMLElement[]): void {
  if (openDialogs++ === 0) pageWasInert = document.body.hasAttribute('inert');
  document.body.setAttribute('inert', '');
  for (const element of pageRegions) element.removeAttribute('inert');
  pageRegions.clear();
  for (const child of Array.from(document.body.children)) {
    const element = child as HTMLElement;
    const live =
      element === overlay ||
      element.matches(LIVE_REGIONS_SELECTOR) ||
      extra.some((region) => element === region || region.contains(element));
    if (live) element.removeAttribute('inert');
    else if (!element.hasAttribute('inert')) element.setAttribute('inert', '');
    if (live || !element.hasAttribute('inert')) pageRegions.add(element);
  }
}

function unmarkPageInert(): void {
  for (const element of pageRegions) element.removeAttribute('inert');
  pageRegions.clear();
  if (openDialogs > 0) openDialogs -= 1;
  if (openDialogs > 0) return;
  if (!pageWasInert) document.body.removeAttribute('inert');
  pageWasInert = null;
}

/**
 * Creates a modal dialog with overlay
 * @param props - Modal properties (title, content, actions, size, etc.)
 * @returns Object with modal element and open/close methods
 */
export function createModal(props: ModalProps): {
  element: HTMLDivElement;
  open: () => void;
  close: () => void;
} {
  // Overlay (backdrop)
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/50 hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  const dialogId = props.id || `pv-modal-${Math.random().toString(36).slice(2, 10)}`;
  modal.id = dialogId;
  if (props.ariaLabel) {
    modal.setAttribute('aria-label', props.ariaLabel);
  }

  // Modal card container
  const modalContent = document.createElement('div');
  const baseClasses =
    'bg-surface rounded-lg shadow-popover relative flex flex-col max-h-[90vh] dark:bg-canvas';
  const sizeClasses = getSizeClasses(props.size || 'md');
  const paddingClasses = 'p-6';

  modalContent.className =
    `${baseClasses} ${sizeClasses} ${paddingClasses} ${props.className || ''}`.trim();

  // Header with title and close button
  const titleId = `${dialogId}-title`;
  const descriptionId = `${dialogId}-description`;

  if (props.title) {
    const header = document.createElement('div');
    header.className = 'flex items-center justify-between mb-4 shrink-0';

    const title = document.createElement('h2');
    title.id = titleId;
    title.textContent = props.title;
    title.className = 'text-xl font-bold text-ink dark:text-ink';
    header.appendChild(title);
    if (!props.ariaLabel) {
      modal.setAttribute('aria-labelledby', titleId);
    }

    // Close button (X) in top-right (user-initiated dismissal → fromAction=false)
    if (props.showClose !== false && (props.closable === undefined || props.closable)) {
      const closeBtn = document.createElement('button');
      // eslint-disable-next-line no-restricted-properties -- static markup, no interpolation
      closeBtn.innerHTML = '&times;';
      closeBtn.className =
        'text-muted-ink hover:text-ink-2 text-3xl leading-none transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded dark:text-ink dark:text-ink';
      closeBtn.setAttribute('aria-label', 'Close modal');
      closeBtn.addEventListener('click', () => {
        close(false);
      });
      header.appendChild(closeBtn);
    }

    modalContent.appendChild(header);
  }

  // Body content
  const body = document.createElement('div');
  body.id = descriptionId;
  body.className = 'mb-6 overflow-y-auto min-h-0';
  if (typeof props.content === 'string') {
    // eslint-disable-next-line no-restricted-properties -- generic component sink; no caller passes untrusted data as a string
    body.innerHTML = props.content;
  } else {
    body.appendChild(props.content);
  }
  modalContent.appendChild(body);
  modal.setAttribute('aria-describedby', descriptionId);

  // Actions footer (buttons)
  if (props.actions && props.actions.length > 0) {
    const footer = document.createElement('div');
    footer.className = 'flex justify-end gap-2 shrink-0';

    props.actions.forEach((action) => {
      const button = createButton(action.label, {
        variant: action.variant || 'secondary',
        onClick: () => {
          // Pass fromAction=true so that close() does not invoke onClose.
          // The action's own onClick is responsible for resolving the promise.
          close(true);
          action.onClick();
        },
      });
      footer.appendChild(button);
    });

    modalContent.appendChild(footer);
  }

  modal.appendChild(modalContent);

  // Close on backdrop click (user-initiated dismissal → fromAction=false)
  if (props.closeOnBackdrop !== false) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        close(false);
      }
    });
  }

  // Focus trap state
  let focusTrap: ReturnType<typeof createFocusTrap> | null = null;
  let escapeHandler: ((e: KeyboardEvent) => void) | null = null;
  let previouslyFocused: HTMLElement | null = null;
  // Tracks whether the modal was closed via an action button click.
  // When true, subsequent close() calls (e.g. from dialogs.ts action onClick
  // calling modal.close() after the wrapper already called close(true)) must
  // not invoke onClose, which would incorrectly resolve the promise as cancelled.
  let closedByAction = false;
  // Set while a dialog over the editor keeps the page inert for itself.
  let editorHold: (() => void) | null = null;

  const open = () => {
    // Store reference to currently focused element before opening modal
    previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Show modal
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    if (props.overEditor) {
      editorHold = markDialogBackground(
        () => markPageInert(modal, props.inertBackground ?? []),
        unmarkPageInert
      );
    }

    // Set up escape key handler if enabled
    if (props.closeOnEscape !== false) {
      escapeHandler = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
          e.preventDefault();
          close(false);
        }
      };
      document.addEventListener('keydown', escapeHandler);
    }

    // Create and activate focus trap
    // The trap will manage Tab/Shift+Tab cycling within the modal
    // but the modal itself manages focus restoration (not the trap)
    focusTrap = createFocusTrap(modalContent, { manageFocus: false });
    focusTrap.activate();
  };

  const close = (fromAction = false) => {
    // If this close was triggered by an action button, record it so that any
    // subsequent close() call (e.g. from dialogs.ts action onClick calling
    // modal.close() after the wrapper already ran close(true)) does not invoke
    // onClose and incorrectly resolve the promise as cancelled.
    if (fromAction) {
      closedByAction = true;
    }

    // Deactivate focus trap
    if (focusTrap) {
      focusTrap.deactivate();
      focusTrap = null;
    }

    // Remove escape key handler
    if (escapeHandler) {
      document.removeEventListener('keydown', escapeHandler);
      escapeHandler = null;
    }

    // Hide modal
    modal.classList.add('hidden');
    document.body.style.overflow = '';
    editorHold?.();
    editorHold = null;

    // Restore focus to previously focused element
    if (previouslyFocused && previouslyFocused.isConnected) {
      previouslyFocused.focus();
    }

    // Only call onClose for user-initiated dismissals (ESC, backdrop, X button).
    // Action buttons (Confirm / Cancel) handle their own promise resolution and
    // must NOT trigger onClose, which would resolve the promise as a cancellation.
    // closedByAction guards against dialogs.ts calling modal.close() inside the
    // action onClick after the wrapper has already called close(true).
    if (!closedByAction && props.onClose) {
      props.onClose();
    }
  };

  return {
    element: modal,
    open,
    close,
  };
}

/**
 * Creates a confirmation modal with OK/Cancel buttons
 * @param message - Confirmation message
 * @param onConfirm - Callback when user confirms
 * @param onCancel - Optional callback when user cancels
 * @returns Modal object
 */
export function createConfirmModal(
  message: string,
  onConfirm: () => void,
  onCancel?: () => void
): {
  element: HTMLDivElement;
  open: () => void;
  close: () => void;
} {
  const modal = createModal({
    title: 'Confirm',
    content: message,
    size: 'sm',
    actions: [
      {
        label: 'Cancel',
        variant: 'secondary',
        onClick: () => {
          modal.close();
          if (onCancel) onCancel();
        },
      },
      {
        label: 'Confirm',
        variant: 'primary',
        onClick: () => {
          modal.close();
          onConfirm();
        },
      },
    ],
  });

  return modal;
}

/**
 * Creates an alert modal with single OK button
 * @param message - Alert message
 * @param onClose - Optional callback when closed
 * @returns Modal object
 */
export function createAlertModal(
  message: string,
  onClose?: () => void
): {
  element: HTMLDivElement;
  open: () => void;
  close: () => void;
} {
  const modal = createModal({
    title: 'Alert',
    content: message,
    size: 'sm',
    actions: [
      {
        label: 'OK',
        variant: 'primary',
        onClick: () => {
          modal.close();
          if (onClose) onClose();
        },
      },
    ],
  });

  return modal;
}

/**
 * Get size classes for modal
 * @param size - Modal size
 * @returns Tailwind classes
 */
function getSizeClasses(size: string): string {
  const sizes: Record<string, string> = {
    sm: 'max-w-sm w-full',
    md: 'max-w-md w-full',
    lg: 'max-w-lg w-full',
    xl: 'max-w-xl w-full',
    '2xl': 'max-w-2xl w-full',
    full: 'max-w-full w-full h-full',
  };
  return sizes[size] || sizes['md'] || '';
}
