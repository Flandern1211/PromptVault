/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/** Focus and inert handling for the edge-attached prompt editor panel. */

import { canReceiveFocus, getFocusableElements, isElementVisible } from '@/utils/focus-management';

// The list's rows sit in #library-layout, and a row carries the actions that
// edit and delete it: making the layout inert would take the editor's own
// starting point (and the next edit) away. So the layout stays live and only
// the list's scrolling container pauses by CSS (see `#prompts-list` below).
const BACKGROUND_SELECTOR = [
  'header[role="banner"]',
  'aside[role="complementary"]',
  '#library-filters-panel',
  'footer[role="contentinfo"]',
  '#mobile-sidebar',
  '#sidebar-backdrop',
].join(',');

// Resolved when the editor closes, not when it opens: the target may be a
// pane the editor covered meanwhile.
let previousFocus: () => HTMLElement | null = () => null;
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

/**
 * A dialog opened over the editor keeps the background inert until it closes.
 * The reading pane beside the editor is not part of that background (the
 * editor leaves the list and the pane usable), but a dialog is modal over
 * the whole page, so it covers the pane too.
 */
export function holdEditorBackground(): (() => void) | null {
  const inEditorBackground = backgroundElements();
  const held = inEditorBackground.filter((element) => inertStack.has(element));
  // With no editor open there is no hold to share; the dialog handles the page.
  if (held.length === 0) return null;
  for (const element of held) {
    const entry = inertStack.get(element);
    if (entry) entry.depth += 1;
  }
  // The pane beside the editor is live while the editor is open, but a dialog
  // is modal over the whole page: it goes inert with the dialog's hold.
  const covered = Array.from(
    document.querySelectorAll<HTMLElement>(DIALOG_COVERED_SELECTOR)
  ).filter((element) => !inEditorBackground.includes(element));
  for (const element of covered) {
    const entry = inertStack.get(element);
    if (!entry) {
      inertStack.set(element, { wasInert: isInert(element), depth: 1 });
      setInert(element, true);
    } else {
      entry.depth += 1;
    }
  }
  return () => {
    for (const element of [...held, ...covered]) {
      const entry = inertStack.get(element);
      if (!entry) continue;
      entry.depth -= 1;
      if (entry.depth > 0) continue;
      setInert(element, entry.wasInert);
      inertStack.delete(element);
    }
  };
}

// A dialog is modal over the whole page, so the pane beside the editor goes
// inert under it as well.
const DIALOG_COVERED_SELECTOR = '#reading-pane';

/**
 * Regions around the editor that become inert while it is open. The list and
 * the reading pane stay operable: the editor is a side panel beside them, and
 * the row it was opened from must keep its actions.
 */
function backgroundElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(BACKGROUND_SELECTOR));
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

/**
 * Where focus goes when the editor closes. By default that is the control
 * that opened it; a flow that opened the editor from elsewhere (a row swipe,
 * which leaves focus behind on the full-screen pane) names its own target.
 */
export interface EditorPanelOptions {
  /** Resolved when the editor closes; takes the place of the opening control. */
  returnFocusTo?: () => HTMLElement | null;
}

export function openEditorPanel(panel: HTMLElement, options: EditorPanelOptions = {}): void {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // A flow that names a target owns the way back: on a phone it opened the
  // editor over the reading pane, so the pane's menu, not the list row that
  // still sits behind it, is where the user was.
  previousFocus =
    options.returnFocusTo ?? (() => (opener && canReceiveFocus(opener) ? opener : null));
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
  // Release the editor's hold. Regions that keep a count from an open dialog
  // stay under it; everything the editor froze comes back: a dialog over an
  // editor cannot outlive the panel that opened it.
  for (const element of backgroundElements()) {
    const entry = inertStack.get(element);
    if (!entry) continue;
    if (entry.depth > 1) {
      entry.depth -= 1;
      continue;
    }
    setInert(element, entry.wasInert);
    inertStack.delete(element);
  }
  for (const [element, entry] of [...inertStack]) {
    entry.depth -= 1;
    if (entry.depth > 0) continue;
    setInert(element, entry.wasInert);
    inertStack.delete(element);
  }
  const target = previousFocus();
  previousFocus = () => null;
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
