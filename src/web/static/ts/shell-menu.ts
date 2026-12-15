/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * App shell menus (spec 012): wires the Settings and Account disclosure menus,
 * the language buttons (menu and drawer) and the offline guard for links that
 * lead to online-only pages.
 *
 * Markup contract: `specs/012-app-shell-navigation/contracts/shell-markup.md`.
 * Trigger and menu ids are defined once in `SHELL_MENUS` below and must match
 * the `app_shell.html` macro.
 */

import { reportError } from '@/telemetry';
import { initDropdown } from '@/utils/dropdown';
import { changeLanguage, getCurrentLanguage } from '@/utils/i18n';
import { initCommandPalette, refreshCommandPaletteTranslations } from '@/command-palette';
import { initThemeToggle } from '@/app/theme-toggle';

/** Trigger and menu ids of the shell disclosure menus. */
export const SHELL_MENUS = [
  { triggerId: 'settings-menu-btn', menuId: 'settings-menu' },
  { triggerId: 'account-menu-btn', menuId: 'account-menu' },
] as const;

const ONLINE_ONLY_LINK_SELECTOR = 'a[data-requires-online]';

const LANGUAGE_OPTION_SELECTOR = 'button[data-lang]';

let onlineNavHandlerInstalled = false;
let languageHandlersInstalled = false;

/** True for form fields and editable regions (same rule as global-shortcuts). */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable === true)
  );
}

function handleOnlineOnlyClick(event: MouseEvent): void {
  if (navigator.onLine) {
    return;
  }
  const target = event.target as Element | null;
  const link = target?.closest?.(ONLINE_ONLY_LINK_SELECTOR) as HTMLAnchorElement | null;
  if (!link) {
    return;
  }
  const href = link.getAttribute('href');
  if (!href || !window.__requireOnlineNav) {
    return;
  }
  event.preventDefault();
  window.__requireOnlineNav(href);
}

/** Active i18next language code (`en`, `zh-CN`) for the pressed button and `documentElement.lang`. */
function activeLanguage(): string | undefined {
  return getCurrentLanguage() || undefined;
}

/**
 * Mark the language button for `lang` as pressed in every copy of the group
 * (Account menu and drawer) and, when `declare` is set, declare it as the
 * document language so screen readers pronounce the shell correctly (FR-034).
 */
function markLanguage(lang: string | undefined, declare: boolean): void {
  if (!lang) {
    return;
  }
  document.querySelectorAll<HTMLElement>(LANGUAGE_OPTION_SELECTOR).forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.lang === lang ? 'true' : 'false');
  });
  if (declare) {
    document.documentElement.lang = lang;
  }
}

function handleLanguageClick(event: MouseEvent): void {
  const target = event.target as Element | null;
  const button = target?.closest?.(LANGUAGE_OPTION_SELECTOR) as HTMLElement | null;
  const lang = button?.dataset.lang;
  if (!lang) {
    return;
  }
  changeLanguage(lang)
    .then(() => markLanguage(lang, true))
    .catch((error: unknown) => reportError('shell-menu', 'changeLanguage', error));
}

/**
 * Initialise the Settings and Account menus, the language buttons and one
 * delegated click handler for `a[data-requires-online]`. Offline, the click is intercepted and
 * handed to `window.__requireOnlineNav`; online, the browser navigates natively
 * (new tab and middle click keep working). Choosing a language calls the
 * existing language switch, then presses that button in both the menu and the
 * drawer and sets `<html lang>`. Safe to call more than once.
 */
export function initShellMenu(): void {
  for (const { triggerId, menuId } of SHELL_MENUS) {
    initDropdown(triggerId, menuId, { ignoreKeyTarget: isTypingTarget });
  }

  if (!onlineNavHandlerInstalled) {
    document.addEventListener('click', handleOnlineOnlyClick);
    onlineNavHandlerInstalled = true;
  }

  if (!languageHandlersInstalled) {
    document.addEventListener('click', handleLanguageClick);
    // Re-sync after every translation refresh (late i18n init, other language controls).
    document.addEventListener('translations-updated', () => {
      markLanguage(activeLanguage(), false);
      refreshCommandPaletteTranslations();
    });
    languageHandlersInstalled = true;
  }
  initThemeToggle();
  initCommandPalette();
  markLanguage(activeLanguage(), false);
}
