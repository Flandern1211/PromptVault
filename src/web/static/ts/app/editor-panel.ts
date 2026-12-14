/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/** Focus and inert handling for the edge-attached prompt editor panel. */

const BACKGROUND_SELECTOR = [
  'header[role="banner"]',
  'aside[role="complementary"]',
  '#library-filters-panel',
  '#library-layout',
  'footer[role="contentinfo"]',
  '#mobile-sidebar',
  '#sidebar-backdrop',
].join(',');

let previousFocus: HTMLElement | null = null;

function backgroundElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(BACKGROUND_SELECTOR));
}

function focusableElements(panel: HTMLElement): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
    )
  ).filter((element) => element.getClientRects().length > 0);
}

export function openEditorPanel(panel: HTMLElement): void {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  backgroundElements().forEach((element) => {
    element.inert = true;
  });
  window.requestAnimationFrame(() => {
    panel.querySelector<HTMLInputElement>('#prompt-title')?.focus();
  });
}

export function closeEditorPanel(): void {
  backgroundElements().forEach((element) => {
    element.inert = false;
  });
  const target = previousFocus;
  previousFocus = null;
  if (target?.isConnected) {
    target.focus({ preventScroll: true });
    return;
  }
  const firstRow = document.querySelector<HTMLElement>('#prompts-list .row-link');
  if (firstRow) firstRow.focus({ preventScroll: true });
  else document.querySelector<HTMLElement>('#main-content')?.focus({ preventScroll: true });
}

/** Keep Tab inside the dialog while it is open. */
export function trapEditorPanelFocus(event: KeyboardEvent, panel: HTMLElement): void {
  if (event.key !== 'Tab') return;
  const focusable = focusableElements(panel);
  if (focusable.length === 0) {
    event.preventDefault();
    panel.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !panel.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}
