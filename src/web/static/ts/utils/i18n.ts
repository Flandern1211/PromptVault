/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * i18next initialization and utilities
 */

import i18next from 'i18next';
import Backend from 'i18next-http-backend';
import LanguageDetector from 'i18next-browser-languagedetector';
import type { TranslationKey } from '@/types/i18n';

type InitCallback = () => void;

const textOptions = new WeakMap<Element, Record<string, unknown>>();

export function setTranslatedText(
  element: HTMLElement,
  key: TranslationKey,
  values: Record<string, unknown>
): void {
  // Values are assigned through textContent, including user-entered search terms.
  const options = { ...values, interpolation: { escapeValue: false } };
  textOptions.set(element, options);
  element.dataset.i18n = key;
  element.textContent = t(key, options);
}

/**
 * Update all elements with data-i18n attribute
 */
export function updateStaticTranslations(): void {
  document.querySelectorAll('[data-i18n]').forEach((element) => {
    const key = element.getAttribute('data-i18n');
    if (!key) return;

    if (key.includes('[') && key.includes(']')) {
      // Support attribute names containing dashes, e.g. `[aria-label]actions.close`.
      const match = key.match(/\[([^\]]+)\](.+)/);
      if (match) {
        const [, attribute, translationKey] = match;
        if (!translationKey) {
          return;
        }
        const translation = tUnsafe(translationKey);
        if (translation && attribute) {
          element.setAttribute(attribute.trim(), translation);
        }
      }
    } else {
      element.textContent = tUnsafe(key, textOptions.get(element));
    }
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((element) => {
    const key = element.getAttribute('data-i18n-placeholder');
    if (key && element instanceof HTMLInputElement) {
      element.placeholder = tUnsafe(key);
    }
  });

  document.querySelectorAll('[data-i18n-title]').forEach((element) => {
    const key = element.getAttribute('data-i18n-title');
    if (key && element instanceof HTMLElement) {
      element.title = tUnsafe(key);
    }
  });

  document.querySelectorAll('[data-i18n-aria-label]').forEach((element) => {
    const key = element.getAttribute('data-i18n-aria-label');
    if (key && element instanceof HTMLElement) {
      element.setAttribute('aria-label', tUnsafe(key));
    }
  });

  document.querySelectorAll('.language-selector').forEach((element) => {
    if (element instanceof HTMLSelectElement) {
      element.value = i18next.language;
    }
  });

  // Keep the declared page language in step with the active one (FR-034).
  const language = i18next.language;
  if (language) {
    document.documentElement.lang = language;
  }

  // Lets code that owns text outside `data-i18n` (e.g. the document title) refresh it.
  document.dispatchEvent(new Event('translations-updated'));
}

/** Persist the explicit UI language for server-rendered navigation. */
function persistLanguage(lang: string): void {
  if (!lang) return;
  document.cookie = `promptvault.lang=${encodeURIComponent(lang)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

/**
 * Initialize i18next with standard configuration
 */
export function initI18n(callback: InitCallback): void {
  i18next
    .use(Backend)
    .use(LanguageDetector)
    .init(
      {
        fallbackLng: 'en',
        supportedLngs: ['en', 'fr', 'es', 'de', 'zh-CN'],
        debug: false,
        backend: {
          loadPath: '/static/locales/{{lng}}.json',
        },
        detection: {
          order: ['localStorage', 'htmlTag', 'navigator'],
          caches: ['localStorage'],
        },
      },
      (err: Error | null) => {
        if (err) {
          // Error is already logged by i18next, just proceed with callback
        }

        persistLanguage(i18next.language);
        const initLanguageSelectors = () => {
          document.querySelectorAll('.language-selector').forEach((el) => {
            if (el instanceof HTMLSelectElement) {
              el.value = i18next.language;
              el.addEventListener('change', () => {
                void changeLanguage(el.value).catch((err) => {
                  console.error('Failed to change language:', err);
                });
              });
            }
          });
        };

        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', () => {
            initLanguageSelectors();
            callback();
          });
        } else {
          initLanguageSelectors();
          callback();
        }
      }
    );
}

/**
 * Change the current language. Refreshes the static translations, then
 * announces the switch with a `language-changed` event on `document`
 * (`detail.language`) for code that owns text outside `data-i18n`, such as
 * tables rendered from fetched data.
 */
export function changeLanguage(lang: string): Promise<void> {
  return new Promise((resolve, reject) => {
    i18next.changeLanguage(lang, (err) => {
      if (err) {
        reject(err);
      } else {
        persistLanguage(lang);
        updateStaticTranslations();
        document.dispatchEvent(new CustomEvent('language-changed', { detail: { language: lang } }));
        resolve();
      }
    });
  });
}

/**
 * Get current language
 */
export function getCurrentLanguage(): string {
  return i18next.language;
}

/**
 * Translate a key with optional interpolation
 */
export function t(key: TranslationKey, options?: Record<string, unknown>): string {
  if (options) {
    return i18next.t(key, options);
  }
  return i18next.t(key);
}

export function tUnsafe(key: string, options?: Record<string, unknown>): string {
  if (options) {
    return i18next.t(key, options);
  }
  return i18next.t(key);
}
