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
let previousInert = new Map<HTMLElement, boolean>();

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

export function openEditorPanel(panel: HTMLElement): void {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  previousInert = new Map(
    backgroundElements().map((element) => [element, isInert(element)] as const)
  );
  previousInert.forEach((_wasInert, element) => {
    setInert(element, true);
  });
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
  const header = document.querySelector<HTMLElement>('header[role="banner"]');
  const firstControl = header ? getFocusableElements(header)[0] : undefined;
  firstControl?.focus({ preventScroll: true });
  if (document.activeElement !== firstControl) document.body.focus();
}

export function closeEditorPanel(): void {
  // Restore the background first, so a target inside it can take focus before
  // the fallback below picks one.
  previousInert.forEach((wasInert, element) => {
    setInert(element, wasInert);
  });
  previousInert.clear();
  const target = previousFocus;
  previousFocus = null;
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
