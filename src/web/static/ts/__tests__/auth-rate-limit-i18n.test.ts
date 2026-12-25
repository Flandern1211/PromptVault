/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import i18next from 'i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../locales/en.json';
import zhCN from '../../locales/zh-CN.json';

vi.mock('@/utils/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/i18n')>();
  return {
    ...actual,
    initI18n: (callback: () => void) => callback(),
    updateStaticTranslations: vi.fn(),
  };
});

vi.mock('@/telemetry', () => ({
  reportError: vi.fn(),
}));

vi.mock('@/utils/notifications', () => ({
  showNotification: vi.fn(),
}));

vi.mock('@/utils/a11y', () => ({
  announce: vi.fn(),
}));

vi.mock('@/utils/secondary-nav', () => ({
  initSecondaryNav: vi.fn(),
}));

vi.mock('@/utils/api', () => ({
  clearStoredTokens: vi.fn(),
  refreshTokens: vi.fn().mockResolvedValue(false),
}));

vi.mock('../profile-2fa', () => ({
  initProfileTwoFactor: vi.fn(),
}));

function createStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

function setupLoginPageDom(): void {
  document.body.innerHTML = `
    <form id="login-form">
      <div id="login-error-summary"></div>
      <input id="username-or-email" aria-describedby="username-error" />
      <p id="username-error" class="hidden"></p>
      <input id="password" type="password" aria-describedby="password-error" />
      <p id="password-error" class="hidden"></p>
      <input id="remember-me" type="checkbox" />
      <button type="submit">Login</button>
    </form>
    <div id="account-locked-message" class="hidden"></div>
    <form id="totp-challenge-form" class="hidden">
      <div id="totp-challenge-error-summary"></div>
      <input id="totp-challenge-code" />
      <p id="totp-challenge-code-error" class="hidden"></p>
      <button type="submit">Verify</button>
      <button type="button" id="totp-challenge-back">Back</button>
    </form>
    <div id="totp-enrollment-required-modal" class="hidden">
      <div id="totp-2fa-card"></div>
    </div>
  `;
}

async function submitRateLimitedLogin(): Promise<void> {
  const { __internal } = await import('../auth');
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: false,
    status: 429,
    headers: new Headers({ 'Retry-After': '900' }),
    json: async () => ({
      error: 'Too many requests. Please slow down and try again later.',
      detail: 'Too many requests. Please slow down and try again later.',
      details: { retry_after_seconds: 900 },
    }),
  });

  (document.getElementById('username-or-email') as HTMLInputElement).value = 'alice';
  (document.getElementById('password') as HTMLInputElement).value =
    'placeholder-not-a-real-password';

  const event = { preventDefault: vi.fn() } as unknown as Event;
  await __internal.handleLoginSubmit(event);
}

describe('auth.ts 429 message with real i18n interpolation', () => {
  beforeAll(async () => {
    await i18next.init({
      lng: 'en',
      fallbackLng: 'en',
      resources: {
        en: { translation: en },
        'zh-CN': { translation: zhCN },
      },
      interpolation: { escapeValue: false },
    });
  });

  beforeEach(() => {
    setupLoginPageDom();
    vi.stubGlobal('localStorage', createStorage());
    vi.stubGlobal('sessionStorage', createStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('renders the wait minutes into the English message', async () => {
    await i18next.changeLanguage('en');
    await submitRateLimitedLogin();

    const errorText = document.getElementById('password-error')?.textContent;
    expect(errorText).toBe('Too many login attempts. Please try again in 15 min.');
    expect(errorText).not.toContain('{{minutes}}');
    expect(document.getElementById('login-error-summary')?.textContent).toContain(
      'Too many login attempts. Please try again in 15 min.'
    );
  });

  it('renders the wait minutes into the zh-CN message', async () => {
    await i18next.changeLanguage('zh-CN');
    await submitRateLimitedLogin();

    const errorText = document.getElementById('password-error')?.textContent;
    expect(errorText).toBe('登录尝试过于频繁，请在 15 分钟后重试。');
    expect(errorText).not.toContain('{{minutes}}');
  });
});
