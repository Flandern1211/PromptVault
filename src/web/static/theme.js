/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* global window, document */

(() => {
  const key = 'promptvault.theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let preference = 'system';

  function apply() {
    document.documentElement.classList.toggle(
      'dark',
      preference === 'dark' || (preference === 'system' && system.matches)
    );
  }

  window.setPromptVaultTheme = (value) => {
    if (value !== 'system' && value !== 'light' && value !== 'dark') return;
    preference = value;
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // The preference still applies for this page when storage is unavailable.
    }
    apply();
  };

  // A cached locale lets the pre-paint gate wait for i18next before the English SSR copy shows.
  try {
    const cachedLang = window.localStorage.getItem('i18nextLng');
    if (cachedLang) {
      document.documentElement.lang = cachedLang;
      document.documentElement.classList.add('i18n-ready');
    }
  } catch {
    // Keep the default language when storage is unavailable.
  }

  function readPreference() {
    try {
      const value = window.localStorage.getItem(key);
      preference = value === 'light' || value === 'dark' ? value : 'system';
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
