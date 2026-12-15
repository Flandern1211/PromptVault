/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const languageMocks = vi.hoisted(() => ({
  changeLanguage: vi.fn(),
  getCurrentLanguage: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock('@/utils/i18n', () => ({
  changeLanguage: languageMocks.changeLanguage,
  getCurrentLanguage: languageMocks.getCurrentLanguage,
}));
vi.mock('@/telemetry', () => ({ reportError: languageMocks.reportError }));

import { initShellMenu, isTypingTarget } from '@/shell-menu';

function key(target: Element, k: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
}

function setOnline(value: boolean): void {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value });
}

/**
 * Dispatch a click and report whether a handler called preventDefault() before
 * the event reached the window. The window listener then cancels the click so
 * jsdom does not attempt a real navigation.
 */
function click(target: Element): { defaultPrevented: boolean } {
  const result = { defaultPrevented: false };
  const spy = (e: Event): void => {
    result.defaultPrevented = e.defaultPrevented;
    e.preventDefault();
  };
  window.addEventListener('click', spy, { once: true });
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  window.removeEventListener('click', spy);
  return result;
}

describe('initShellMenu', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <header>
        <div>
          <button id="settings-menu-btn" aria-expanded="false" aria-controls="settings-menu">Settings</button>
          <ul id="settings-menu" class="hidden" aria-label="Settings">
            <li><a id="s-cat" href="/manage-categories" data-requires-online><span id="s-cat-label">Categories</span></a></li>
            <li><a id="s-doc" href="http://docs.example">Docs</a></li>
          </ul>
        </div>
        <div>
          <button id="account-menu-btn" aria-expanded="false" aria-controls="account-menu">Account</button>
          <div id="account-menu" class="hidden" aria-label="Account">
            <a id="a-profile" href="/auth/profile" data-requires-online>Profile</a>
            <div role="group" aria-label="Language">
              <button id="a-lang" type="button" data-lang="en" aria-pressed="false">English</button>
              <button id="a-lang-fr" type="button" data-lang="fr" aria-pressed="false">Français</button>
              <button id="a-lang-zh-CN" type="button" data-lang="zh-CN" aria-pressed="false">简体中文</button>
            </div>
          </div>
        </div>
        <div id="drawer" role="group" aria-label="Language">
          <button id="d-lang" type="button" data-lang="en" aria-pressed="false">EN</button>
          <button id="d-lang-fr" type="button" data-lang="fr" aria-pressed="false">FR</button>
          <button id="d-lang-zh-CN" type="button" data-lang="zh-CN" aria-pressed="false">中</button>
        </div>
        <input id="search" type="text" />
        <div id="editable" contenteditable="true"></div>
      </header>
      <p id="outside">outside</p>`;
    setOnline(true);
    window.__requireOnlineNav = vi.fn();
    languageMocks.changeLanguage.mockReset().mockResolvedValue(undefined);
    languageMocks.getCurrentLanguage.mockReset().mockReturnValue('en');
    languageMocks.reportError.mockReset();
    document.documentElement.lang = 'en';
    initShellMenu();
  });

  afterEach(() => {
    delete window.__requireOnlineNav;
    setOnline(true);
  });

  const hidden = (id: string): boolean =>
    (document.getElementById(id) as HTMLElement).classList.contains('hidden');
  const el = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;

  it('opens and closes the Settings menu', () => {
    el('settings-menu-btn').click();
    expect(hidden('settings-menu')).toBe(false);
    expect(el('settings-menu-btn').getAttribute('aria-expanded')).toBe('true');
    key(el('s-cat'), 'Escape');
    expect(hidden('settings-menu')).toBe(true);
    expect(document.activeElement).toBe(el('settings-menu-btn'));
  });

  it('opens and closes the Account menu and moves focus between its items', () => {
    key(el('account-menu-btn'), 'ArrowDown');
    expect(hidden('account-menu')).toBe(false);
    expect(document.activeElement).toBe(el('a-profile'));
    key(el('a-profile'), 'ArrowDown');
    expect(document.activeElement).toBe(el('a-lang'));
    el('outside').click();
    expect(hidden('account-menu')).toBe(true);
  });

  it('tolerates pages without the shell markup', () => {
    document.body.innerHTML = '';
    expect(() => initShellMenu()).not.toThrow();
  });

  it('intercepts an online-only link click while offline', () => {
    setOnline(false);
    const event = click(el('s-cat-label'));
    expect(event.defaultPrevented).toBe(true);
    expect(window.__requireOnlineNav).toHaveBeenCalledTimes(1);
    expect(window.__requireOnlineNav).toHaveBeenCalledWith('/manage-categories');
  });

  it('lets an online-only link navigate while online', () => {
    const event = click(el('a-profile'));
    expect(event.defaultPrevented).toBe(false);
    expect(window.__requireOnlineNav).not.toHaveBeenCalled();
  });

  it('does not intercept links without data-requires-online while offline', () => {
    setOnline(false);
    const event = click(el('s-doc'));
    expect(event.defaultPrevented).toBe(false);
    expect(window.__requireOnlineNav).not.toHaveBeenCalled();
  });

  it('does not intercept clicks outside any link', () => {
    setOnline(false);
    const event = click(el('outside'));
    expect(event.defaultPrevented).toBe(false);
    expect(window.__requireOnlineNav).not.toHaveBeenCalled();
  });

  it('lets the click through offline when no online-nav helper is registered', () => {
    setOnline(false);
    delete window.__requireOnlineNav;
    const event = click(el('a-profile'));
    expect(event.defaultPrevented).toBe(false);
  });

  it('installs the delegated handler once, even if initialised again', () => {
    initShellMenu();
    setOnline(false);
    click(el('a-profile'));
    expect(window.__requireOnlineNav).toHaveBeenCalledTimes(1);
  });

  it('ignores menu key events that come from an input', () => {
    el('settings-menu-btn').click();
    const input = document.createElement('input');
    el('settings-menu').appendChild(input);
    el('s-cat').focus();
    key(input, 'Escape');
    expect(hidden('settings-menu')).toBe(false);
    key(input, 'ArrowDown');
    expect(document.activeElement).toBe(el('s-cat'));
  });

  describe('language group', () => {
    it('returns focus to the Account trigger when a language button closes the menu', () => {
      el('account-menu-btn').click();
      el('a-lang-fr').focus();
      el('a-lang-fr').click();
      expect(hidden('account-menu')).toBe(true);
      expect(document.activeElement).toBe(el('account-menu-btn'));
    });

    const pressed = (id: string): string | null => el(id).getAttribute('aria-pressed');
    const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

    it('marks the current language as pressed in the menu and the drawer on init', () => {
      expect(pressed('a-lang')).toBe('true');
      expect(pressed('d-lang')).toBe('true');
      expect(pressed('a-lang-fr')).toBe('false');
      expect(pressed('d-lang-fr')).toBe('false');
    });

    it('matches the exact regional language code instead of truncating it', () => {
      languageMocks.getCurrentLanguage.mockReturnValue('zh-CN');
      initShellMenu();
      expect(pressed('a-lang-zh-CN')).toBe('true');
      expect(pressed('d-lang-zh-CN')).toBe('true');
      expect(pressed('a-lang')).toBe('false');
    });

    it('calls the existing language switch when an option is chosen', async () => {
      el('a-lang-fr').click();
      await flush();
      expect(languageMocks.changeLanguage).toHaveBeenCalledTimes(1);
      expect(languageMocks.changeLanguage).toHaveBeenCalledWith('fr');
    });

    it('sets aria-pressed on the chosen option and clears the others', async () => {
      el('a-lang-fr').click();
      await flush();
      expect(pressed('a-lang-fr')).toBe('true');
      expect(pressed('a-lang')).toBe('false');
    });

    it('keeps the menu and the drawer copies in sync', async () => {
      el('d-lang-fr').click();
      await flush();
      expect(pressed('d-lang-fr')).toBe('true');
      expect(pressed('a-lang-fr')).toBe('true');
      expect(pressed('d-lang')).toBe('false');
      expect(pressed('a-lang')).toBe('false');
    });

    it('updates the declared document language (FR-034)', async () => {
      el('a-lang-fr').click();
      expect(document.documentElement.lang).toBe('en');
      await flush();
      expect(document.documentElement.lang).toBe('fr');
    });

    it('re-syncs the pressed state when translations are refreshed', () => {
      languageMocks.getCurrentLanguage.mockReturnValue('fr');
      document.dispatchEvent(new Event('translations-updated'));
      expect(pressed('a-lang-fr')).toBe('true');
      expect(pressed('d-lang-fr')).toBe('true');
      expect(pressed('a-lang')).toBe('false');
    });

    it('keeps the region subtag when re-syncing the language (zh-CN)', () => {
      languageMocks.getCurrentLanguage.mockReturnValue('zh-CN');
      document.dispatchEvent(new Event('translations-updated'));
      expect(pressed('a-lang-zh-CN')).toBe('true');
      expect(pressed('d-lang-zh-CN')).toBe('true');
      expect(pressed('a-lang')).toBe('false');
    });

    it('declares the full language code on the document element', async () => {
      el('a-lang-zh-CN').click();
      await flush();
      expect(document.documentElement.lang).toBe('zh-CN');
    });

    it('leaves the pressed state and document language alone when the switch fails', async () => {
      languageMocks.changeLanguage.mockRejectedValueOnce(new Error('nope'));
      el('a-lang-fr').click();
      await flush();
      expect(pressed('a-lang')).toBe('true');
      expect(pressed('a-lang-fr')).toBe('false');
      expect(document.documentElement.lang).toBe('en');
      expect(languageMocks.reportError).toHaveBeenCalledWith(
        'shell-menu',
        'changeLanguage',
        expect.any(Error)
      );
    });

    it('installs the handler once, even if initialised again', async () => {
      initShellMenu();
      el('a-lang-fr').click();
      await flush();
      expect(languageMocks.changeLanguage).toHaveBeenCalledTimes(1);
    });

    it('ignores clicks on other buttons', async () => {
      el('settings-menu-btn').click();
      await flush();
      expect(languageMocks.changeLanguage).not.toHaveBeenCalled();
    });
  });

  describe('isTypingTarget', () => {
    it('recognises inputs, textareas, selects and contenteditable regions', () => {
      expect(isTypingTarget(el('search'))).toBe(true);
      expect(isTypingTarget(document.createElement('textarea'))).toBe(true);
      expect(isTypingTarget(document.createElement('select'))).toBe(true);
      const editable = el('editable');
      // jsdom does not implement isContentEditable; emulate the browser.
      Object.defineProperty(editable, 'isContentEditable', { value: true });
      expect(isTypingTarget(editable)).toBe(true);
    });

    it('rejects other elements and null', () => {
      expect(isTypingTarget(el('settings-menu-btn'))).toBe(false);
      expect(isTypingTarget(null)).toBe(false);
    });
  });
});
