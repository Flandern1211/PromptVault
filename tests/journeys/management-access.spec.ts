// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect } from '@playwright/test';
import { createRegularUser, login, test } from '../e2e/fixtures/auth';

for (const role of ['viewer', 'editor'] as const) {
  test(`offers tag and category management by role: ${role}`, async ({
    page,
    browser,
    baseURL,
  }) => {
    const user = await createRegularUser(page, undefined, role);
    const context = await browser.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    });
    try {
      const userPage = await context.newPage();
      await login(userPage, user);
      // The role is known once the account menu shows the user's name.
      await expect(userPage.locator('#account-user-name')).toHaveText(user.username);

      const sidebarButton = userPage.getByRole('button', {
        name: 'Categories & tags',
        exact: true,
      });
      await userPage.locator('#settings-menu-btn').click();
      const menuLink = userPage.locator('#settings-menu a[href="/organize"]');

      if (role === 'viewer') {
        await expect(menuLink).toBeHidden();
        await expect(sidebarButton).toBeHidden();
        expect((await userPage.goto('/organize'))?.status()).toBe(403);
      } else {
        await expect(menuLink).toBeVisible();
        await expect(sidebarButton).toBeVisible();
        await menuLink.click();
        await userPage.waitForURL('**/organize');
        await expect(userPage.locator('#settings-menu a[href="/organize"]')).toHaveAttribute(
          'aria-current',
          'page'
        );
      }
    } finally {
      await context.close();
    }
  });
}
