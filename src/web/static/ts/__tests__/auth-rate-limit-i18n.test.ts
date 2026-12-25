/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { readFileSync } from 'node:fs';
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
      <div id="login-error-summary" class="hidden"></div>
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

async function submitLogin(status: number, payload: unknown, retryAfter?: string): Promise<void> {
  const { __internal } = await import('../auth');
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: false,
    status,
    headers: new Headers(retryAfter ? { 'Retry-After': retryAfter } : {}),
    json: async () => payload,
  });

  (document.getElementById('username-or-email') as HTMLInputElement).value = 'alice';
  (document.getElementById('password') as HTMLInputElement).value =
    'placeholder-not-a-real-password';

  const event = { preventDefault: vi.fn() } as unknown as Event;
  await __internal.handleLoginSubmit(event);
}

describe('login failures with real i18n interpolation', () => {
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
    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal('localStorage', createStorage());
    vi.stubGlobal('sessionStorage', createStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it.each([
    ['en', 900, 'Too many login attempts. Please try again in about 15 min.'],
    ['zh-CN', 900, '登录尝试过于频繁，请在约 15 分钟后重试。'],
    ['en', 45, 'Too many login attempts. Please try again in 45 sec.'],
    ['zh-CN', 45, '登录尝试过于频繁，请在 45 秒后重试。'],
    ['en', 260, 'Too many login attempts. Please try again in 4 min 20 sec.'],
    ['zh-CN', 260, '登录尝试过于频繁，请在 4 分 20 秒后重试。'],
    // The reported "11m20s shown as 11 minutes" case must not round or truncate.
    ['en', 680, 'Too many login attempts. Please try again in 11 min 20 sec.'],
    ['zh-CN', 680, '登录尝试过于频繁，请在 11 分 20 秒后重试。'],
  ] as const)(
    'renders %s wait %ss exactly once and keeps inputs',
    async (lng, seconds, expected) => {
      await i18next.changeLanguage(lng);
      await submitLogin(
        429,
        {
          error: 'Too many requests. Please slow down and try again later.',
          detail: 'Too many requests. Please slow down and try again later.',
          details: { retry_after_seconds: seconds },
        },
        String(seconds)
      );

      const summary = document.getElementById('login-error-summary');
      expect(summary?.textContent).toBe(expected);
      expect(summary?.classList.contains('hidden')).toBe(false);
      expect(summary?.querySelector('a, ul, li')).toBeNull();
      expect(summary?.textContent).not.toContain('Too many requests');
      // No duplicate field-level rate-limit message.
      expect(document.getElementById('password-error')?.textContent).toBe('');
      expect(document.getElementById('password-error')?.classList.contains('hidden')).toBe(true);
      expect((document.getElementById('username-or-email') as HTMLInputElement).value).toBe(
        'alice'
      );
      expect((document.getElementById('password') as HTMLInputElement).value).toBe(
        'placeholder-not-a-real-password'
      );
    }
  );

  it('uses a compact inline alert in the login template without a permanent required hint', () => {
    const source = readFileSync('src/web/templates/auth/login.html', 'utf8');
    const bannerTag = source.match(/<div\s+id="login-error-summary"[\s\S]*?>/)?.[0] ?? '';

    expect(source).not.toContain('id="password-hint"');
    expect(source).not.toContain('auth.requiredField');
    expect(bannerTag).toContain('class="hidden');
    expect(bannerTag).not.toContain('validation-error-banner');
    expect(source).not.toContain('aria-describedby="password-hint');
  });

  it.each([
    ['en', 'Incorrect username or password.'],
    ['zh-CN', '用户名或密码错误'],
  ] as const)('uses the localized credentials copy on 401 in %s', async (lng, expected) => {
    await i18next.changeLanguage(lng);
    await submitLogin(401, { detail: 'Invalid credentials' });

    const summary = document.getElementById('login-error-summary');
    expect(summary?.textContent).toBe(expected);
    expect(summary?.classList.contains('hidden')).toBe(false);
    expect(summary?.querySelector('a, ul, li')).toBeNull();
    expect(summary?.textContent).not.toContain('Invalid credentials');
    expect(document.getElementById('password-error')?.textContent).toBe('');
    expect(document.getElementById('password-error')?.classList.contains('hidden')).toBe(true);
  });

  it.each([
    [401, 'Account is temporarily locked due to multiple failed login attempts.', '账户已被锁定'],
    [403, 'This account has been deactivated. Please contact support.', '账户未激活'],
  ] as const)(
    'maps %s account state to localized copy without raw English',
    async (status, detail, expected) => {
      await i18next.changeLanguage('zh-CN');
      await submitLogin(status, { detail });

      const summary = document.getElementById('login-error-summary');
      expect(summary?.textContent).toContain(expected);
      expect(summary?.textContent).not.toContain(detail);
    }
  );

  it('shows a server error for non-JSON 5xx responses', async () => {
    await i18next.changeLanguage('zh-CN');
    const { __internal } = await import('../auth');
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      headers: new Headers(),
      json: async () => {
        throw new SyntaxError('Unexpected token');
      },
    });
    (document.getElementById('username-or-email') as HTMLInputElement).value = 'alice';
    (document.getElementById('password') as HTMLInputElement).value =
      'placeholder-not-a-real-password';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleLoginSubmit(event);

    expect(document.getElementById('login-error-summary')?.textContent).toBe(
      '服务器暂时不可用，请稍后再试。'
    );
  });

  it('clears the inline error as soon as the user edits an input', async () => {
    await i18next.changeLanguage('zh-CN');
    const { __internal } = await import('../auth');
    __internal.setupLoginForm();
    await submitLogin(401, { detail: 'Invalid credentials' });
    expect(document.getElementById('login-error-summary')?.classList.contains('hidden')).toBe(
      false
    );

    (document.getElementById('password') as HTMLInputElement).dispatchEvent(new Event('input'));
    expect(document.getElementById('login-error-summary')?.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('login-error-summary')?.textContent).toBe('');
  });

  it('never displays the permanent Required field hint on a non-empty password', async () => {
    await i18next.changeLanguage('zh-CN');
    await submitLogin(401, { detail: 'Invalid credentials' });

    const passwordField = document.getElementById('password') as HTMLInputElement;
    expect(passwordField.value).toBe('placeholder-not-a-real-password');
    expect(passwordField.getAttribute('aria-describedby')).not.toContain('password-hint');
    expect(document.getElementById('password-hint')).toBeNull();
    expect(document.body.textContent).not.toContain('必填字段');
    expect(document.body.textContent).not.toContain('请输入密码');
  });

  it('asks for a password only when the submitted password is empty', async () => {
    await i18next.changeLanguage('zh-CN');
    const { __internal } = await import('../auth');
    (document.getElementById('username-or-email') as HTMLInputElement).value = 'alice';
    (document.getElementById('password') as HTMLInputElement).value = '';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleLoginSubmit(event);

    expect(document.getElementById('password-error')?.textContent).toBe('请输入密码');
    expect(document.getElementById('password-error')?.classList.contains('hidden')).toBe(false);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
