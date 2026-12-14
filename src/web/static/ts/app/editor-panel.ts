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
  // The reading pane sits inside the layout on every width, and keeps its
  // own tab stops and menu; name it too in case the layout changes.
  '#reading-pane',
  'footer[role="contentinfo"]',
  '#mobile-sidebar',
  '#sidebar-backdrop',
].join(',');

let previousFocus: HTMLElement | null = null;
// The mobile drawer is already inert while closed; the editor must put it
// back exactly as it found it rather than always clearing the attribute.
let previousInert = new Map<HTMLElement, boolean>();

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

/** False for elements that a layout engine would not paint (hidden, inert). */
function isRendered(element: HTMLElement): boolean {
  if (element.closest('[hidden], [inert]')) return false;
  if (element.getClientRects().length > 0) return true;
  // jsdom has no layout, so fall back to the styles that hide an element.
  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

/**
 * Matches elements that can take focus. `[tabindex]` is filtered below by its
 * value, so a control parked at -1 (or a natively disabled one) is skipped.
 */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable="true"]',
  '[tabindex]',
].join(',');

/** False for a control the browser skips: disabled, or tabindex -1 or below. */
function canReceiveFocus(element: HTMLElement): boolean {
  if (element.matches(':disabled')) return false;
  if (element.getAttribute('aria-disabled') === 'true') return false;
  const tabindex = element.getAttribute('tabindex');
  return tabindex === null || Number(tabindex) >= 0;
}

/** Elements of the panel a Tab press can actually land on, in DOM order. */
function focusableElements(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => canReceiveFocus(element) && isRendered(element)
  );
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
  return Boolean(
    // The page itself is not a control to return focus to.
    target &&
    target !== document.body &&
    target.isConnected &&
    isRendered(target) &&
    !target.matches(':disabled') &&
    target.getAttribute('aria-disabled') !== 'true' &&
    !target.closest('[inert]')
  );
}

/** The first row that can actually take focus, skipping hidden or disabled ones. */
function firstFocusableRow(): HTMLElement | null {
  const rows = Array.from(document.querySelectorAll<HTMLElement>('#prompts-list .row-link'));
  return rows.find((row) => canRestoreFocus(row)) ?? null;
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
  if (canRestoreFocus(target)) {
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
  const firstControl = header?.querySelector<HTMLElement>(
    'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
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
