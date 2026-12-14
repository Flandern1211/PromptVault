// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect } from '@playwright/test';
import { test, createRegularUser, login } from '../e2e/fixtures/auth';

test('a user can delete their own account from the profile page', async ({
  page,
  browser,
  baseURL,
}) => {
  const user = await createRegularUser(page);

  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const userPage = await context.newPage();
  try {
    await login(userPage, user);
    await userPage.goto('/auth/profile', { waitUntil: 'networkidle' });

    await userPage.locator('#delete-account-open').click();
    const dialog = userPage.getByRole('dialog', { name: /delete/i });
    await expect(dialog).toBeVisible();

    // Four wrong passwords must leave the account available for another attempt.
    for (let attempt = 0; attempt < 4; attempt++) {
      await userPage.locator('#delete-account-password').fill('not-the-password');
      const response = userPage.waitForResponse(
        (result) =>
          new URL(result.url()).pathname === '/api/auth/me' &&
          result.request().method() === 'DELETE'
      );
      await userPage.locator('#delete-account-confirm').click();
      expect((await response).status()).toBe(401);
      await expect(userPage.locator('#delete-account-error')).toBeVisible();
      await expect(dialog).toBeVisible();
    }

    // Escape closes the dialog without deleting.
    await userPage.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(userPage.locator('#delete-account-open')).toBeFocused();

    // Correct password: account deleted, user sent to the login page.
    await userPage.locator('#delete-account-open').click();
    await userPage.locator('#delete-account-password').fill(user.password);
    await userPage.locator('#delete-account-confirm').click();
    await userPage.waitForURL(/\/auth\/login/);

    // The credentials no longer work.
    const retry = await userPage.request.post('/api/auth/login', {
      data: { username_or_email: user.username, password: user.password },
    });
    expect(retry.status(), await retry.text()).toBe(401);
  } finally {
    await context.close();
  }
});
