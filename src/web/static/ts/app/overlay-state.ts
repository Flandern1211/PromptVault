/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/** True while a modal, menu, autocomplete or popover owns the interaction. */
import { isCommandPaletteOpen } from '@/command-palette';
import { isMobileDrawerOpen } from '@/mobile-nav';
import { isSearchOverlayOpen } from '@/search-overlay';
import { hasDialogOverEditor } from './editor-panel';
import { isFiltersPanelOpen } from './filters-panel';

const OVERLAY_SELECTOR = [
  '[role="dialog"]:not(.hidden)',
  'dialog[open]',
  '[role="menu"]:not(.hidden)',
  '#tag-autocomplete:not(.hidden)',
].join(',');

const OVERLAY_TARGET_SELECTOR = [
  '[role="dialog"]:not(#prompt-editor)',
  'dialog[open]',
  '[role="menu"]',
  '#command-palette',
  '#tag-autocomplete',
  '.pane-menu',
].join(',');

function openOverlayElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR)).filter(
    (overlay) =>
      overlay.id !== 'prompt-editor' &&
      overlay.id !== 'mobile-sidebar' &&
      !overlay.classList.contains('hidden') &&
      !overlay.hasAttribute('hidden') &&
      overlay.getAttribute('aria-hidden') !== 'true' &&
      !overlay.hasAttribute('inert') &&
      overlay.inert !== true
  );
}

export function hasOpenOverlay(): boolean {
  return (
    hasDialogOverEditor() ||
    isMobileDrawerOpen() ||
    isSearchOverlayOpen() ||
    isCommandPaletteOpen() ||
    isFiltersPanelOpen() ||
    openOverlayElements().length > 0
  );
}

export function isOverlayTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(OVERLAY_TARGET_SELECTOR));
}
