// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect, request, test, type BrowserContext, type Page } from '@playwright/test';
import { adminCredentials } from '../e2e/fixtures/auth';

type ThemeName = 'dark' | 'light' | 'system';

interface FrameSample {
  reason: string;
  path: string;
  at: number;
  darkClass: boolean;
  effectiveLuminance: number;
  effectiveBackground: string;
}

interface Credentials {
  username: string;
  password: string;
}

async function createUserWithTheme(
  baseURL: string | undefined,
  theme: ThemeName
): Promise<Credentials> {
  if (!baseURL) throw new Error('baseURL is required for theme fixtures');
  const api = await request.newContext({ baseURL });
  try {
    const adminLogin = await api.post('/api/auth/login', {
      data: { username_or_email: adminCredentials.username, password: adminCredentials.password },
    });
    expect(adminLogin.ok(), `admin login failed: ${await adminLogin.text()}`).toBeTruthy();
    const adminToken = ((await adminLogin.json()) as { access_token: string }).access_token;

    const username = `th_${theme[0]}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const password = 'E2e-User-Password123!';
    const created = await api.post('/api/admin/users', {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: {
        username,
        email: `${username}@example.com`,
        password,
        confirm_password: password,
        role: 'editor',
        email_verified: true,
      },
    });
    expect(created.status(), `creating user failed: ${await created.text()}`).toBe(201);

    const userLogin = await api.post('/api/auth/login', {
      data: { username_or_email: username, password },
    });
    expect(userLogin.ok(), `user login failed: ${await userLogin.text()}`).toBeTruthy();
    const userToken = ((await userLogin.json()) as { access_token: string }).access_token;
    const patched = await api.patch('/api/auth/me', {
      headers: { Authorization: `Bearer ${userToken}` },
      data: { theme },
    });
    expect(patched.ok(), `setting theme failed: ${await patched.text()}`).toBeTruthy();
    return { username, password };
  } finally {
    await api.dispose();
  }
}

async function installFrameSampler(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const storageKey = '__pvThemeFrameSamples';

    interface Sample {
      reason: string;
      path: string;
      at: number;
      darkClass: boolean;
      effectiveLuminance: number;
      effectiveBackground: string;
    }

    const samples: Sample[] = [];
    try {
      const existing = sessionStorage.getItem(storageKey);
      if (existing) samples.push(...(JSON.parse(existing) as Sample[]));
    } catch {
      // First document in this tab.
    }

    function parseColor(value: string): { r: number; g: number; b: number; a: number } | null {
      const match = /rgba?\(([^)]+)\)/.exec(value);
      if (!match?.[1]) return null;
      const parts = match[1].split(/[,\s/]+/).map(Number);
      if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) return null;
      const [r = 0, g = 0, b = 0, alpha] = parts;
      return { r, g, b, a: alpha ?? 1 };
    }

    function record(reason: string): void {
      const root = document.documentElement;
      if (!root) return;
      const htmlStyle = getComputedStyle(root);
      const body = document.body;
      const bodyStyle = body ? getComputedStyle(body) : null;
      const htmlColor = parseColor(htmlStyle.backgroundColor);
      const bodyColor = bodyStyle ? parseColor(bodyStyle.backgroundColor) : null;
      const effective =
        bodyColor && bodyColor.a > 0
          ? bodyColor
          : htmlColor && htmlColor.a > 0
            ? htmlColor
            : { r: 255, g: 255, b: 255, a: 1 };
      const luminance = (0.2126 * effective.r + 0.7152 * effective.g + 0.0722 * effective.b) / 255;
      samples.push({
        reason,
        path: location.pathname,
        at: Date.now(),
        darkClass: root.classList.contains('dark'),
        effectiveLuminance: luminance,
        effectiveBackground: `rgb(${effective.r}, ${effective.g}, ${effective.b})`,
      });
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(samples));
      } catch {
        // Storage is best-effort; the in-memory array still has every sample.
      }
    }

    const tick = (): void => {
      if ((window as unknown as { __pvThemeSamplingStopped?: boolean }).__pvThemeSamplingStopped) {
        return;
      }
      record('frame');
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    document.addEventListener('readystatechange', () => record('readystatechange'));
    document.addEventListener('DOMContentLoaded', () => record('domcontentloaded'), { once: true });
    window.addEventListener('load', () => record('load'), { once: true });
  });
}

async function readAndStopSampling(page: Page): Promise<FrameSample[]> {
  return page.evaluate(() => {
    (window as unknown as { __pvThemeSamplingStopped?: boolean }).__pvThemeSamplingStopped = true;
    const raw = sessionStorage.getItem('__pvThemeFrameSamples');
    return raw ? (JSON.parse(raw) as FrameSample[]) : [];
  });
}

function expectAllSamplesMatch(samples: FrameSample[], theme: 'dark' | 'light', label: string) {
  expect(samples.length, `${label}: no frames were sampled`).toBeGreaterThan(0);
  for (const sample of samples) {
    if (theme === 'dark') {
      expect
        .soft(sample.darkClass, `${label} ${sample.path} (${sample.reason}) dark class`)
        .toBe(true);
      expect
        .soft(
          sample.effectiveLuminance,
          `${label} ${sample.path} (${sample.reason}) background ${sample.effectiveBackground}`
        )
        .toBeLessThan(0.25);
    } else {
      expect
        .soft(sample.darkClass, `${label} ${sample.path} (${sample.reason}) dark class`)
        .toBe(false);
      expect
        .soft(
          sample.effectiveLuminance,
          `${label} ${sample.path} (${sample.reason}) background ${sample.effectiveBackground}`
        )
        .toBeGreaterThan(0.75);
    }
  }
}

async function signIn(page: Page, credentials: Credentials): Promise<void> {
  await page.locator('#username-or-email').fill(credentials.username);
  await page.locator('#password').fill(credentials.password);
  await page.locator('#login-form button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/auth/'));
}

async function submitSignInAndCaptureSuccessTime(
  page: Page,
  credentials: Credentials
): Promise<number> {
  await page.locator('#username-or-email').fill(credentials.username);
  await page.locator('#password').fill(credentials.password);
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/api/auth/login') && response.request().method() === 'POST'
  );
  await page.locator('#login-form button[type="submit"]').click();
  const response = await responsePromise;
  expect(response.ok(), `Login returned ${response.status()}`).toBeTruthy();
  return Date.now();
}

test('dark account: login page is dark from the first frame through sign-in', async ({
  page,
  context,
  baseURL,
}) => {
  const credentials = await createUserWithTheme(baseURL, 'dark');
  await installFrameSampler(context);
  await context.addCookies([{ name: 'promptvault_theme', value: 'dark', url: baseURL! }]);

  await page.goto('/auth/login');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await signIn(page, credentials);
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);

  const samples = await readAndStopSampling(page);
  const loginSamples = samples.filter((sample) => sample.path === '/auth/login');
  const librarySamples = samples.filter((sample) => sample.path === '/');
  expectAllSamplesMatch(loginSamples, 'dark', 'dark login page');
  expectAllSamplesMatch(librarySamples, 'dark', 'dark library');
  expect(
    loginSamples.some((sample) => sample.reason === 'domcontentloaded'),
    'login page DOMContentLoaded frame was sampled'
  ).toBe(true);
});

test('dark account: logout keeps the theme and re-login never paints a light frame', async ({
  page,
  context,
  baseURL,
}) => {
  const credentials = await createUserWithTheme(baseURL, 'dark');

  // First sign-in on a fresh browser establishes the server-readable theme cookie.
  await page.goto('/auth/login');
  await signIn(page, credentials);
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await expect
    .poll(async () => (await context.cookies()).find((c) => c.name === 'promptvault_theme')?.value)
    .toBe('dark');

  await page.locator('#account-menu-btn').click();
  await page.locator('#logout-btn').click();
  await expect(page).toHaveURL(/\/auth\/login/);
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  expect(
    (await context.cookies()).find((cookie) => cookie.name === 'promptvault_theme')?.value,
    'logout must keep the theme cookie'
  ).toBe('dark');

  // Re-open the login page in a fresh tab so the sampler sees its very first frame.
  await installFrameSampler(context);
  const reloginPage = await context.newPage();
  await reloginPage.goto('/auth/login');
  await expect(reloginPage.locator('html')).toHaveClass(/\bdark\b/);
  await signIn(reloginPage, credentials);
  await expect(reloginPage.locator('html')).toHaveClass(/\bdark\b/);

  const samples = await readAndStopSampling(reloginPage);
  const loginSamples = samples.filter((sample) => sample.path === '/auth/login');
  const librarySamples = samples.filter((sample) => sample.path === '/');
  expectAllSamplesMatch(loginSamples, 'dark', 're-login page');
  expectAllSamplesMatch(librarySamples, 'dark', 're-login library');
  await reloginPage.close();
});

test('light account on a dark OS never flashes dark on login or navigation', async ({
  page,
  context,
  baseURL,
}) => {
  const credentials = await createUserWithTheme(baseURL, 'light');
  await installFrameSampler(context);
  await context.addCookies([{ name: 'promptvault_theme', value: 'light', url: baseURL! }]);
  await page.emulateMedia({ colorScheme: 'dark' });

  await page.goto('/auth/login');
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  await signIn(page, credentials);
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);

  const samples = await readAndStopSampling(page);
  const loginSamples = samples.filter((sample) => sample.path === '/auth/login');
  const librarySamples = samples.filter((sample) => sample.path === '/');
  expectAllSamplesMatch(loginSamples, 'light', 'light login page');
  expectAllSamplesMatch(librarySamples, 'light', 'light library');
});

test('system account follows the OS scheme from the first frame', async ({
  page,
  context,
  baseURL,
}) => {
  const credentials = await createUserWithTheme(baseURL, 'system');
  await installFrameSampler(context);
  await context.addCookies([{ name: 'promptvault_theme', value: 'system', url: baseURL! }]);
  await page.emulateMedia({ colorScheme: 'dark' });

  await page.goto('/auth/login');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await signIn(page, credentials);
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);

  const samples = await readAndStopSampling(page);
  const loginSamples = samples.filter((sample) => sample.path === '/auth/login');
  const librarySamples = samples.filter((sample) => sample.path === '/');
  expectAllSamplesMatch(loginSamples, 'dark', 'system/dark login page');
  expectAllSamplesMatch(librarySamples, 'dark', 'system/dark library');
});

test('light login page with a dark account stays light until navigation then turns dark', async ({
  page,
  context,
  baseURL,
}) => {
  const credentials = await createUserWithTheme(baseURL, 'dark');
  await installFrameSampler(context);
  await context.addCookies([{ name: 'promptvault_theme', value: 'light', url: baseURL! }]);

  await page.goto('/auth/login');
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  const respondedAt = await submitSignInAndCaptureSuccessTime(page, credentials);

  // Still on the login page with the success toast: it must keep the page's
  // existing light theme instead of flipping to the account's dark theme.
  await page.waitForTimeout(150);
  expect(new URL(page.url()).pathname).toBe('/auth/login');
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);

  await page.waitForURL((url) => !url.pathname.startsWith('/auth/'));
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);

  const samples = await readAndStopSampling(page);
  const loginSamples = samples.filter((sample) => sample.path === '/auth/login');
  const librarySamples = samples.filter((sample) => sample.path === '/');
  expectAllSamplesMatch(loginSamples, 'light', 'light login page before dark account library');
  expectAllSamplesMatch(librarySamples, 'dark', 'dark library after light login page');
  const postSuccessLoginSamples = loginSamples.filter((sample) => sample.at >= respondedAt);
  expect(
    postSuccessLoginSamples.length,
    'login page frames after successful login were sampled'
  ).toBeGreaterThan(0);
  expectAllSamplesMatch(
    postSuccessLoginSamples,
    'light',
    'light login page after success before navigation'
  );
});

test('dark login page with a light account stays dark until navigation then turns light', async ({
  page,
  context,
  baseURL,
}) => {
  const credentials = await createUserWithTheme(baseURL, 'light');
  await installFrameSampler(context);
  await context.addCookies([{ name: 'promptvault_theme', value: 'dark', url: baseURL! }]);

  await page.goto('/auth/login');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  const respondedAt = await submitSignInAndCaptureSuccessTime(page, credentials);

  // Still on the login page with the success toast: keep its dark theme until
  // the library renders the light account's theme on navigation.
  await page.waitForTimeout(150);
  expect(new URL(page.url()).pathname).toBe('/auth/login');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);

  await page.waitForURL((url) => !url.pathname.startsWith('/auth/'));
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);

  const samples = await readAndStopSampling(page);
  const loginSamples = samples.filter((sample) => sample.path === '/auth/login');
  const librarySamples = samples.filter((sample) => sample.path === '/');
  expectAllSamplesMatch(loginSamples, 'dark', 'dark login page before light account library');
  expectAllSamplesMatch(librarySamples, 'light', 'light library after dark login page');
  const postSuccessLoginSamples = loginSamples.filter((sample) => sample.at >= respondedAt);
  expect(
    postSuccessLoginSamples.length,
    'login page frames after successful login were sampled'
  ).toBeGreaterThan(0);
  expectAllSamplesMatch(
    postSuccessLoginSamples,
    'dark',
    'dark login page after success before navigation'
  );
});
