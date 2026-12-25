// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { adminCredentials, login } from '../e2e/fixtures/auth';
import { createPrompt, paneTitle, row } from '../e2e/helpers/library';

test('sign in, sign out, and deny access to a protected route', async ({ page }) => {
  await login(page, adminCredentials);
  await expect(page).toHaveURL(/\/$/);
  await page.locator('#account-menu-btn').click();
  await page.locator('#logout-btn').click();
  await expect(page).toHaveURL(/\/auth\/login/);
  const response = await page.request.get('/api/auth/me');
  expect(response.status()).toBe(401);
  const protectedPage = await page.goto('/admin/users');
  expect(protectedPage?.status()).toBe(401);
});

test('an expired access token reloads straight into the target page', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
  });
  try {
    const page = await context.newPage();
    await login(page, adminCredentials);
    // Let the post-login library page finish its initial API calls before the
    // access cookie is expired. Otherwise a 401-triggered refresh still in
    // flight from this page is aborted by the deep-link navigation below after
    // the server has already rotated the refresh token, so the next page's
    // refresh presents the old token and trips reuse detection.
    await page.waitForLoadState('networkidle');
    const title = `Refresh ${randomUUID()}`;
    const id = await createPrompt(page, title, 'Still visible after the token expires.');

    // Leave the refresh session alive but make the access cookie unreadable,
    // exactly what the server sees after the 15-minute access token expires.
    const access = (await context.cookies()).find((cookie) => cookie.name === 'access_token');
    expect(access).toBeDefined();
    await context.addCookies([{ ...access!, value: 'expired' }]);

    const loginRequests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/auth/login') {
        loginRequests.push(request.url());
      }
    });

    // Deep link: the first paint must be the prompt's page, not the login form.
    await page.goto(`/prompts/${id}`, { waitUntil: 'networkidle' });
    await expect(page).not.toHaveURL(/\/auth\/login/);
    await expect(page.locator('#login-form')).toHaveCount(0);
    await expect(row(page, title)).toBeVisible();
    await expect(paneTitle(page)).toHaveText(title);

    // Expire the freshly refreshed access cookie too, then reload: same
    // behavior, still no login detour.
    const refreshed = (await context.cookies()).find((cookie) => cookie.name === 'access_token');
    expect(refreshed).toBeDefined();
    await context.addCookies([{ ...refreshed!, value: 'expired' }]);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('#login-form')).toHaveCount(0);
    await expect(paneTitle(page)).toHaveText(title);
    expect(loginRequests).toEqual([]);
  } finally {
    await context.close();
  }
});
