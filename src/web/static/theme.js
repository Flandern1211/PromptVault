/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* global window, document, CustomEvent */

/*
 * Pre-paint theme bootstrap. This file is also rendered inline in every page's
 * <head> (see macros/theme_bootstrap.html) so the server-readable cookie and
 * the local copy can be applied before stylesheets or body content paint.
 */
(() => {
  const key = 'promptvault.theme';
  const cookieName = 'promptvault_theme';
  const cookieMaxAge = 60 * 60 * 24 * 365;
  const darkBackground = '#0b0f14';
  const lightBackground = '#f7f8fa';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let preference = 'system';

  function isValid(value) {
    return value === 'system' || value === 'light' || value === 'dark';
  }

  function readStoredCookie() {
    try {
      const prefix = `${cookieName}=`;
      const cookies = document.cookie ? document.cookie.split(';') : [];
      for (const part of cookies) {
        const trimmed = part.trim();
        if (trimmed.startsWith(prefix)) {
          return decodeURIComponent(trimmed.slice(prefix.length));
        }
      }
    } catch {
      // Fall back to localStorage when cookies are unavailable.
    }
    return null;
  }

  function persist(value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // The preference still applies for this page when storage is unavailable.
    }
    try {
      const secure = window.location && window.location.protocol === 'https:' ? '; secure' : '';
      document.cookie =
        `${cookieName}=${encodeURIComponent(value)}; path=/; ` +
        `max-age=${cookieMaxAge}; samesite=lax${secure}`;
    } catch {
      // The cookie is an optimization; localStorage still carries the choice.
    }
  }

  function apply() {
    const dark = preference === 'dark' || (preference === 'system' && system.matches);
    const root = document.documentElement;
    root.classList.toggle('dark', dark);
    root.style.colorScheme = dark ? 'dark' : 'light';
    root.style.backgroundColor = dark ? darkBackground : lightBackground;
    window.dispatchEvent(
      new CustomEvent('promptvault:theme-changed', {
        detail: { theme: dark ? 'dark' : 'light' },
      })
    );
  }

  window.setPromptVaultTheme = (value) => {
    if (!isValid(value)) return;
    preference = value;
    persist(value);
    apply();
  };

  // Persist the signed-in account's preference without repainting the page
  // that is about to navigate away. The target page renders the theme from
  // the cookie in its first frame instead.
  window.storePromptVaultTheme = (value) => {
    if (!isValid(value)) return;
    persist(value);
  };

  function readPreference() {
    const cookieValue = readStoredCookie();
    if (isValid(cookieValue)) {
      preference = cookieValue;
      apply();
      return;
    }
    try {
      const value = window.localStorage.getItem(key);
      preference = isValid(value) ? value : 'system';
    } catch {
      // Keep the current preference when storage is unavailable.
    }
    apply();
  }

  system.addEventListener('change', apply);
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) readPreference();
  });
  readPreference();
})();
