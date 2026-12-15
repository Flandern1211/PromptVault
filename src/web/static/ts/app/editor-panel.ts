/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/** Focus and inert handling for the edge-attached prompt editor panel. */

import { canReceiveFocus, getFocusableElements, isElementVisible } from '@/utils/focus-management';

const BACKGROUND_SELECTOR = [
  'header[role="banner"]',
  'aside[role="complementary"]',
  '#library-filters-panel',
  '#library-layout',
  // The reading pane sits inside the layout on every width, and keeps its
  // own tab stops and menu; name it too in case the layout changes.
  '#reading-pane',
  'footer[role="contentinfo"]',
  '#mobile-sidebar',
  '#sidebar-backdrop',
].join(',');

// Below `lg` the reading pane overlays the whole screen and the editor
// replaces it in turn, so it stays out of the background there.
const READING_PANE_SELECTOR = '#reading-pane';
const WIDE_LAYOUT_QUERY = '(min-width: 1024px)';

let previousFocus: HTMLElement | null = null;
// The mobile drawer is already inert while closed; the editor must put it
// back exactly as it found it rather than always clearing the attribute.
//
// Dialogs stack: a share or version-history modal opened from the editor
// joins the same background. One entry per region, reference-counted, so the
// editor closing while that modal is still up leaves the background inert
// and the last dialog to close restores what each region had at first.
interface InertEntry {
  wasInert: boolean;
  depth: number;
}
const inertStack = new Map<HTMLElement, InertEntry>();

/** A dialog opened over the editor keeps the background inert until it closes. */
export function holdEditorBackground(): () => void {
  const held = backgroundElements().filter((element) => inertStack.has(element));
  for (const element of held) {
    const entry = inertStack.get(element);
    if (entry) entry.depth += 1;
  }
  return () => {
    for (const element of held) {
      const entry = inertStack.get(element);
      if (!entry) continue;
      entry.depth -= 1;
      if (entry.depth > 0) continue;
      setInert(element, entry.wasInert);
      inertStack.delete(element);
    }
  };
}

/** True from the `lg` breakpoint, where the list and the pane sit side by side. */
function isWideLayout(): boolean {
  return window.matchMedia?.(WIDE_LAYOUT_QUERY).matches === true;
}

/** Regions around the editor that become inert while it is open. */
function backgroundElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(BACKGROUND_SELECTOR)).filter(
    (element) => !(element.matches(READING_PANE_SELECTOR) && !isWideLayout())
  );
}

/** jsdom and older engines track inert as an attribute, not the property. */
function isInert(element: HTMLElement): boolean {
  return element.inert === true || element.hasAttribute('inert');
}

function setInert(element: HTMLElement, value: boolean): void {
  element.inert = value;
  if (value) element.setAttribute('inert', '');
  else element.removeAttribute('inert');
}

/** True while the edge-attached editor is the active dialog. */
export function isEditorPanelOpen(): boolean {
  const editor = document.getElementById('prompt-editor');
  return Boolean(editor && !editor.classList.contains('hidden'));
}

/** True while a dialog (share, history) is open over the editor. */
export function hasDialogOverEditor(): boolean {
  return [...inertStack.values()].some((entry) => entry.depth > 1);
}

export function openEditorPanel(panel: HTMLElement): void {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  for (const element of backgroundElements()) {
    const entry = inertStack.get(element);
    if (entry) {
      entry.depth += 1;
      continue;
    }
    inertStack.set(element, { wasInert: isInert(element), depth: 1 });
    setInert(element, true);
  }
  window.requestAnimationFrame(() => {
    panel.querySelector<HTMLInputElement>('#prompt-title')?.focus();
  });
}

function canRestoreFocus(target: HTMLElement | null): target is HTMLElement {
  // A target inside a background region was inert until closeEditorPanel
  // restored it; the caller runs this after that restoration.
  return Boolean(
    target && target !== document.body && target.isConnected && canReceiveFocus(target)
  );
}

/** The first row that can actually take focus, skipping hidden or disabled ones. */
function firstFocusableRow(): HTMLElement | null {
  const rows = Array.from(document.querySelectorAll<HTMLElement>('#prompts-list .row-link'));
  return rows.find((row) => canRestoreFocus(row) && isElementVisible(row)) ?? null;
}

/**
 * The skip link's target: focusing it announces the main region. It sits in a
 * background that was inert while the panel was open, so the caller restores
 * the background before this runs.
 */
function focusMain(): boolean {
  const main = document.querySelector<HTMLElement>('#main-content');
  if (!main) return false;
  if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
  main.focus({ preventScroll: true });
  return document.activeElement === main;
}

function restoreFocus(target: HTMLElement | null): void {
  if (canRestoreFocus(target) && isElementVisible(target)) {
    target.focus({ preventScroll: true });
    if (document.activeElement === target) return;
  }
  const firstRow = firstFocusableRow();
  if (firstRow) {
    firstRow.focus({ preventScroll: true });
    if (document.activeElement === firstRow) return;
  }
  // The main region is the skip-link target: give it a programmatic tab stop.
  if (focusMain()) return;
  // Last resort: the first control of the page that can take focus now that
  // the background is restored (the header's, or whatever stands in for it).
  const page = document.querySelector<HTMLElement>('body');
  const firstControl = page ? getFocusableElements(page)[0] : undefined;
  firstControl?.focus({ preventScroll: true });
  if (!firstControl || document.activeElement !== firstControl) document.body.focus();
}

/**
 * Close the editor. A dialog opened over it keeps the page inert until it
 * closes too, but focus may not go back into a background that is still
 * inert: it lands on that dialog instead.
 */
export function closeEditorPanel(): void {
  // Release the editor's hold. Regions a modal opened over it still holds stay
  // inert; the last dialog to close restores them.
  for (const [element, entry] of [...inertStack]) {
    entry.depth -= 1;
    if (entry.depth > 0) continue;
    setInert(element, entry.wasInert);
    inertStack.delete(element);
  }
  const target = previousFocus;
  previousFocus = null;
  // Let whichever dialog owns the page put focus on its first control.
  if (hasDialogOverEditor()) return;
  restoreFocus(target);
}

/** Keep Tab inside the dialog while it is open. */
export function trapEditorPanelFocus(event: KeyboardEvent, panel: HTMLElement): void {
  if (event.key !== 'Tab') return;
  const focusable = getFocusableElements(panel);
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
