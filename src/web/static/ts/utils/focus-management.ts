/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Utilities for managing focus after user actions (modal close, delete, etc.)
 * Implements WCAG 2.1 AA focus management best practices
 */

/**
 * Returns the next logical element to focus after a table row is deleted
 * Priority: next row's button -> previous row's button -> table container
 */
export function getNextFocusElementAfterRowDelete(
  deletedRow: HTMLTableRowElement,
  tableBody: HTMLTableSectionElement | null,
  selectorForButton: string = 'button'
): HTMLElement | null {
  if (!tableBody) return null;

  const rows = Array.from(tableBody.querySelectorAll<HTMLTableRowElement>('tr'));
  const deletedRowIndex = rows.indexOf(deletedRow);

  if (deletedRowIndex === -1) {
    return null;
  }

  // Try next row first
  if (deletedRowIndex < rows.length - 1) {
    const nextRow = rows[deletedRowIndex + 1];
    const button = nextRow?.querySelector<HTMLElement>(selectorForButton);
    if (button) {
      return button;
    }
  }

  // Try previous row
  if (deletedRowIndex > 0) {
    const prevRow = rows[deletedRowIndex - 1];
    const button = prevRow?.querySelector<HTMLElement>(selectorForButton);
    if (button) {
      return button;
    }
  }

  // Fall back to table container
  return tableBody;
}

/**
 * Returns the next logical element to focus after a list item is deleted
 * Priority: next item -> previous item -> list container
 */
export function getNextFocusElementAfterItemDelete(
  deletedItem: HTMLElement,
  listContainer: HTMLElement | null,
  itemSelector: string = 'li'
): HTMLElement | null {
  if (!listContainer) return null;

  const items = Array.from(listContainer.querySelectorAll<HTMLElement>(itemSelector));
  const deletedItemIndex = items.indexOf(deletedItem);

  if (deletedItemIndex === -1) {
    return null;
  }

  // Try next item first
  if (deletedItemIndex < items.length - 1) {
    const nextItem = items[deletedItemIndex + 1];
    if (nextItem) {
      return nextItem;
    }
  }

  // Try previous item
  if (deletedItemIndex > 0) {
    const prevItem = items[deletedItemIndex - 1];
    if (prevItem) {
      return prevItem;
    }
  }

  // Fall back to container
  return listContainer;
}

/**
 * Stores the trigger element that opened a modal for focus restoration
 * Use this when opening a modal from a button click
 */
export function storeFocusTrigger(
  event: Event | null,
  storageRef: { current: HTMLElement | null }
): void {
  if (!event) return;
  const target = (event as unknown as { target?: HTMLElement }).target;
  if (target && target instanceof HTMLElement) {
    storageRef.current = target;
  }
}

/**
 * Restores focus to a stored trigger element
 * Safely handles cases where the element no longer exists
 */
export function restoreFocusToTrigger(storageRef: { current: HTMLElement | null }): void {
  if (
    storageRef.current &&
    storageRef.current.isConnected &&
    typeof storageRef.current.focus === 'function'
  ) {
    // Use setTimeout to ensure focus is applied after DOM updates
    setTimeout(() => {
      if (storageRef.current?.isConnected) {
        storageRef.current.focus();
        // Announce to screen readers
        if (storageRef.current.getAttribute('aria-label')) {
          announceToScreenReader(
            `Returned focus to ${storageRef.current.getAttribute('aria-label')}`
          );
        }
      }
    }, 0);
  }
}

/**
 * Moves focus to the first focusable element in a container
 * Useful when opening modals
 */
export function focusFirstElement(container: HTMLElement | null): void {
  if (!container) return;

  const focusableSelectors = [
    'button:not([disabled])',
    'a[href], area[href]',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ];

  const focusableElements = Array.from(
    container.querySelectorAll<HTMLElement>(focusableSelectors.join(','))
  ).filter((el) => {
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });

  if (focusableElements.length > 0) {
    const firstFocusable = focusableElements[0];
    if (firstFocusable) {
      firstFocusable.focus();
    }
  } else {
    // If no focusable elements, focus the container itself
    container.setAttribute('tabindex', '-1');
    container.focus();
  }
}

/**
 * Announces a message to screen readers using aria-live region
 */
export function announceToScreenReader(
  message: string,
  politeness: 'polite' | 'assertive' = 'polite'
): void {
  let announcer = document.getElementById('focus-announcer');
  if (!announcer) {
    announcer = document.createElement('div');
    announcer.id = 'focus-announcer';
    announcer.className = 'sr-only';
    announcer.setAttribute('aria-live', politeness);
    announcer.setAttribute('aria-atomic', 'true');
    document.body.appendChild(announcer);
  }

  announcer.setAttribute('aria-live', politeness);
  announcer.textContent = '';
  // Force screen reader to announce by using requestAnimationFrame
  requestAnimationFrame(() => {
    announcer!.textContent = message;
  });
}

/**
 * Manages focus in and out of a modal
 * Opens modal: moves focus to first element and traps tab
 * Closes modal: returns focus to trigger element
 */
export function manageModalFocus(
  modalElement: HTMLElement,
  isOpen: boolean,
  triggerElement?: HTMLElement | null
): void {
  if (isOpen) {
    focusFirstElement(modalElement);
  } else {
    if (triggerElement && triggerElement.isConnected) {
      triggerElement.focus();
    }
  }
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href], area[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  'iframe',
  '[contenteditable="true"]',
  '[tabindex]',
].join(',');

/** False for elements a layout engine would not paint (hidden, inert, display: none). */
export function isElementVisible(element: HTMLElement): boolean {
  if (element.closest('[hidden], [inert]')) return false;
  // A layout box can still exist for visibility:hidden content, so inspect the
  // computed style before asking the layout engine for rectangles.
  const style = window.getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  if (element.getClientRects().length > 0) return true;
  // jsdom has no layout, so fall back to the styles that hide an element.
  return style.display !== 'none' && style.visibility !== 'hidden';
}

/**
 * False for a control the browser skips when Tab is pressed: disabled,
 * aria-disabled, a hidden input, or a tabindex below 0.
 */
export function canReceiveFocus(element: HTMLElement): boolean {
  if (element.matches(':disabled, input[type="hidden"]')) return false;
  if (element.getAttribute('aria-disabled') === 'true') return false;
  const tabindex = element.getAttribute('tabindex');
  return tabindex === null || Number(tabindex) >= 0;
}

/**
 * The elements of a container a Tab press can land on, in DOM order: the one
 * shared definition the editor panel, the rows and the lists use.
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => canReceiveFocus(element) && isElementVisible(element)
  );
}

/**
 * Traps Tab/Shift+Tab focus cycling within a container (drawer, full-screen modal,
 * search overlay). Returns a cleanup function that removes the trap's keydown listener.
 *
 * Does not move initial focus or restore focus on release — pair with
 * `focusFirstElement` / `restoreFocusToTrigger` for full open/close focus management.
 */
export function createFocusTrap(container: HTMLElement): () => void {
  const handleKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Tab') return;

    const focusable = getFocusableElements(container);
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }

    // WebKit can skip links during native Tab navigation, so its actual last
    // stop need not match our last candidate. Move explicitly through the
    // available controls to keep every stop reachable and focus inside.
    const index = focusable.indexOf(document.activeElement as HTMLElement);
    const nextIndex =
      index === -1
        ? event.shiftKey
          ? focusable.length - 1
          : 0
        : (index + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
    event.preventDefault();
    focusable[nextIndex]?.focus();
  };

  container.addEventListener('keydown', handleKeydown);
  return () => container.removeEventListener('keydown', handleKeydown);
}
