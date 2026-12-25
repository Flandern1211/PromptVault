/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '@/utils/i18n';

vi.mock('@/utils/i18n', () => ({
  initI18n: (callback: () => void) => callback(),
  t: vi.fn((key: string) => key),
  updateStaticTranslations: vi.fn(),
}));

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

const mockInitProfileTwoFactor = vi.fn();
vi.mock('../profile-2fa', () => ({
  initProfileTwoFactor: (...args: unknown[]) => mockInitProfileTwoFactor(...args),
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

describe('auth.ts login challenge step', () => {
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

  it('shows the challenge step and hides the login form when login returns a challenge_token', async () => {
    const { __internal } = await import('../auth');
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ challenge_token: 'challenge-abc', expires_in: 120 }),
    });

    (document.getElementById('username-or-email') as HTMLInputElement).value = 'alice';
    (document.getElementById('password') as HTMLInputElement).value =
      'placeholder-not-a-real-password';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleLoginSubmit(event);

    expect(document.getElementById('login-form')?.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('totp-challenge-form')?.classList.contains('hidden')).toBe(
      false
    );
    expect(__internal.getPendingChallengeToken()).toBe('challenge-abc');
  });

  it('does not treat a normal (non-2FA) login response as a challenge', async () => {
    const { __internal } = await import('../auth');
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ access_token: 'a', refresh_token: 'r' }),
    });

    (document.getElementById('username-or-email') as HTMLInputElement).value = 'alice';
    (document.getElementById('password') as HTMLInputElement).value =
      'placeholder-not-a-real-password';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleLoginSubmit(event);

    expect(document.getElementById('totp-challenge-form')?.classList.contains('hidden')).toBe(true);
    expect(sessionStorage.getItem('access_token')).toBe('a');
  });

  it('submitting a valid code exchanges the challenge and stores tokens', async () => {
    const { __internal } = await import('../auth');

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ access_token: 'access-1', refresh_token: 'refresh-1' }),
    });

    __internal.showTwoFactorChallengeStep('challenge-abc', false);
    (document.getElementById('totp-challenge-code') as HTMLInputElement).value = '123456';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleTwoFactorChallengeSubmit(event);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/auth/login/2fa',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ challenge_token: 'challenge-abc', code: '123456' }),
      })
    );
    expect(sessionStorage.getItem('access_token')).toBe('access-1');
    expect(sessionStorage.getItem('refresh_token')).toBe('refresh-1');
  });

  it('shows an inline error on a wrong code (401) without leaving the challenge step', async () => {
    const { __internal } = await import('../auth');

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ detail: 'Invalid or expired authentication code.' }),
    });

    __internal.showTwoFactorChallengeStep('challenge-abc', false);
    (document.getElementById('totp-challenge-code') as HTMLInputElement).value = '000000';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleTwoFactorChallengeSubmit(event);

    const errorEl = document.getElementById('totp-challenge-code-error');
    // Translated message (the i18n mock returns the key), not the English
    // server detail, and the element must actually be shown: `hidden` hides it
    // from sighted users and from screen readers alike.
    expect(errorEl?.textContent).toBe('auth.login.twoFactorInvalidCode');
    expect(errorEl?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('totp-challenge-code')?.getAttribute('aria-invalid')).toBe(
      'true'
    );
    expect(document.getElementById('totp-challenge-form')?.classList.contains('hidden')).toBe(
      false
    );
  });

  it('resets to the password step on an expired/consumed challenge (410)', async () => {
    const { __internal } = await import('../auth');

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 410,
      json: async () => ({ detail: 'Your two-factor authentication challenge has expired.' }),
    });

    __internal.showTwoFactorChallengeStep('challenge-abc', false);
    (document.getElementById('totp-challenge-code') as HTMLInputElement).value = '123456';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleTwoFactorChallengeSubmit(event);

    expect(document.getElementById('login-form')?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('totp-challenge-form')?.classList.contains('hidden')).toBe(true);
    expect(__internal.getPendingChallengeToken()).toBeNull();
  });

  it('the back button resets to the password step without calling fetch', async () => {
    const { __internal } = await import('../auth');
    __internal.setupLoginForm();
    __internal.showTwoFactorChallengeStep('challenge-abc', false);

    globalThis.fetch = vi.fn();
    document.getElementById('totp-challenge-back')?.dispatchEvent(new Event('click'));

    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(document.getElementById('login-form')?.classList.contains('hidden')).toBe(false);
    expect(__internal.getPendingChallengeToken()).toBeNull();
  });

  it('shows a localized wait time and visible field error on a 429 login', async () => {
    const { __internal } = await import('../auth');
    vi.mocked(t).mockClear();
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

    const errorEl = document.getElementById('password-error');
    expect(t).toHaveBeenCalledWith('auth.login.rateLimited', { minutes: 15 });
    expect(errorEl?.textContent).toBe('auth.login.rateLimited');
    expect(errorEl?.classList.contains('hidden')).toBe(false);
    expect(errorEl?.classList.contains('validation-error-visible')).toBe(true);
    expect(document.getElementById('password')?.getAttribute('aria-invalid')).toBe('true');
    const summary = document.getElementById('login-error-summary');
    const summaryLink = summary?.querySelector('a');
    expect(summary?.style.display).toBe('block');
    expect(summaryLink?.getAttribute('href')).toBe('#password');
    expect(summaryLink?.textContent).toBe('auth.login.rateLimited');
  });

  it('falls back to details.retry_after_seconds when Retry-After header is missing', async () => {
    const { __internal } = await import('../auth');
    vi.mocked(t).mockClear();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({
        error: 'Too many requests. Please slow down and try again later.',
        details: { retry_after_seconds: 180 },
      }),
    });

    (document.getElementById('username-or-email') as HTMLInputElement).value = 'alice';
    (document.getElementById('password') as HTMLInputElement).value =
      'placeholder-not-a-real-password';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleLoginSubmit(event);

    expect(t).toHaveBeenCalledWith('auth.login.rateLimited', { minutes: 3 });
    expect(document.getElementById('password-error')?.textContent).toBe('auth.login.rateLimited');
  });

  it('prefers the Retry-After header over details.retry_after_seconds', async () => {
    const { __internal } = await import('../auth');
    vi.mocked(t).mockClear();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers({ 'Retry-After': '60' }),
      json: async () => ({
        error: 'Too many requests. Please slow down and try again later.',
        details: { retry_after_seconds: 900 },
      }),
    });

    (document.getElementById('username-or-email') as HTMLInputElement).value = 'alice';
    (document.getElementById('password') as HTMLInputElement).value =
      'placeholder-not-a-real-password';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleLoginSubmit(event);

    expect(t).toHaveBeenCalledWith('auth.login.rateLimited', { minutes: 1 });
    expect(t).not.toHaveBeenCalledWith('auth.login.rateLimited', { minutes: 15 });
    expect(document.getElementById('password-error')?.textContent).toBe('auth.login.rateLimited');
  });

  it('shows data.error when a login failure only has the error field', async () => {
    const { __internal } = await import('../auth');
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Login service unavailable' }),
    });

    (document.getElementById('username-or-email') as HTMLInputElement).value = 'alice';
    (document.getElementById('password') as HTMLInputElement).value =
      'placeholder-not-a-real-password';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleLoginSubmit(event);

    expect(document.getElementById('password-error')?.textContent).toBe(
      'Login service unavailable'
    );
    expect(document.getElementById('password-error')?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('login-error-summary')?.textContent).toContain(
      'Login service unavailable'
    );
  });
});

describe('auth.ts mandatory enrollment interstitial', () => {
  beforeEach(() => {
    setupLoginPageDom();
    vi.stubGlobal('localStorage', createStorage());
    vi.stubGlobal('sessionStorage', createStorage());
    mockInitProfileTwoFactor.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('shows the interstitial and mounts the 2FA card when login returns enrollment_required', async () => {
    const { __internal } = await import('../auth');
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'a',
        refresh_token: 'r',
        enrollment_required: true,
      }),
    });

    (document.getElementById('username-or-email') as HTMLInputElement).value = 'alice';
    (document.getElementById('password') as HTMLInputElement).value =
      'placeholder-not-a-real-password';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleLoginSubmit(event);

    expect(
      document.getElementById('totp-enrollment-required-modal')?.classList.contains('hidden')
    ).toBe(false);
    expect(mockInitProfileTwoFactor).toHaveBeenCalledWith(false, expect.any(Function));
    // Tokens are still stored — a real session exists while enrollment is pending.
    expect(sessionStorage.getItem('access_token')).toBe('a');
  });

  it('does not show the interstitial for a normal login', async () => {
    const { __internal } = await import('../auth');
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ access_token: 'a', refresh_token: 'r' }),
    });

    (document.getElementById('username-or-email') as HTMLInputElement).value = 'alice';
    (document.getElementById('password') as HTMLInputElement).value =
      'placeholder-not-a-real-password';

    const event = { preventDefault: vi.fn() } as unknown as Event;
    await __internal.handleLoginSubmit(event);

    expect(
      document.getElementById('totp-enrollment-required-modal')?.classList.contains('hidden')
    ).toBe(true);
    expect(mockInitProfileTwoFactor).not.toHaveBeenCalled();
  });

  it('moves focus into the interstitial and keeps Tab inside it', async () => {
    const { __internal } = await import('../auth');
    const card = document.getElementById('totp-2fa-card') as HTMLElement;
    card.innerHTML =
      '<button id="first-in-modal">One</button><button id="last-in-modal">Two</button>';
    const modal = document.getElementById('totp-enrollment-required-modal') as HTMLElement;
    (document.getElementById('username-or-email') as HTMLInputElement).focus();

    __internal.showEnrollmentRequiredInterstitial();

    expect(modal.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.id).toBe('first-in-modal');

    // Tab from the last control must wrap to the first, not escape to the
    // login form behind the dialog.
    (document.getElementById('last-in-modal') as HTMLElement).focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement?.id).toBe('first-in-modal');

    // Shift+Tab from the first control wraps to the last.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
    );
    expect(document.activeElement?.id).toBe('last-in-modal');
  });

  it('hides the interstitial once enrollment completes', async () => {
    const { __internal } = await import('../auth');

    __internal.showEnrollmentRequiredInterstitial();

    expect(
      document.getElementById('totp-enrollment-required-modal')?.classList.contains('hidden')
    ).toBe(false);
    expect(mockInitProfileTwoFactor).toHaveBeenCalledTimes(1);

    const onEnrolled = mockInitProfileTwoFactor.mock.calls[0]?.[1] as () => void;
    onEnrolled();

    expect(
      document.getElementById('totp-enrollment-required-modal')?.classList.contains('hidden')
    ).toBe(true);
  });
});
