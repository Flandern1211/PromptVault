// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect } from '@playwright/test';
import { adminCredentials, createRegularUser, login, test } from '../e2e/fixtures/auth';

const variants = [
  { language: 'en', colorScheme: 'light', action: 'Reset two-factor authentication' },
  {
    language: 'fr',
    colorScheme: 'dark',
    action: 'Réinitialiser l’authentification à deux facteurs',
  },
  { language: 'es', colorScheme: 'light', action: 'Restablecer la autenticación de dos factores' },
  { language: 'de', colorScheme: 'dark', action: 'Zwei-Faktor-Authentifizierung zurücksetzen' },
] as const;

for (const { language, colorScheme, action } of variants) {
  test(`2FA recovery dialog works by keyboard in ${language} on a narrow ${colorScheme} layout`, async ({
    page,
  }, testInfo) => {
    const user = await createRegularUser(page);
    await page.addInitScript(
      ({ language, colorScheme }) => {
        localStorage.setItem('i18nextLng', language);
        localStorage.setItem('promptvault.theme', colorScheme);
      },
      { language, colorScheme }
    );
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/admin/users');
    const row = page.getByRole('row').filter({ hasText: user.username });
    const trigger = row.getByRole('button', { name: `${action} ${user.username}` });
    await trigger.press('Enter');
    const dialog = page.getByRole('dialog', { name: action });
    await expect(dialog.getByText(user.username, { exact: false })).toBeVisible();
    await expect(page.locator('html')).toHaveClass(
      colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/
    );
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThan(0);
    expect(box!.x + box!.width).toBeLessThan(360);
    expect(box!.y + box!.height).toBeLessThan(640);
    await testInfo.attach('recovery-dialog', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    const cancel = dialog.locator('#reset-2fa-cancel');
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: action })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
}

test('administrator resets another account and the old browser session loses access', async ({
  page,
  browser,
  baseURL,
}) => {
  const user = await createRegularUser(page);
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const target = await context.newPage();
    await login(target, user);
    const pending = await target.request.post('/api/auth/2fa/enroll');
    expect(pending.status()).toBe(201);

    await page.goto('/admin/users');
    const trigger = page.getByRole('button', {
      name: `Reset two-factor authentication ${user.username}`,
    });
    const ownRow = page.getByRole('row').filter({ hasText: adminCredentials.username });
    await expect(ownRow.locator('button[data-action="reset-2fa"]')).toHaveCount(0);
    await trigger.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Reset two-factor authentication' });
    await expect(dialog.getByText('they must set it up again', { exact: false })).toBeVisible();
    const password = dialog.getByLabel('Your current password');
    const confirm = dialog.getByRole('button', { name: 'Reset two-factor authentication' });
    await password.fill('wrong-password');
    await confirm.press('Enter');
    await expect(dialog.getByRole('alert')).toContainText('Check your password');
    await expect(password).toBeEmpty();
    await password.fill(adminCredentials.password);
    await confirm.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText('Notify the user through a trusted channel.', { exact: false })
    ).toBeVisible();
    expect((await target.request.get('/api/auth/me')).status()).toBe(401);

    await login(target, user);
    const fresh = await target.request.post('/api/auth/2fa/enroll');
    expect(fresh.status()).toBe(201);
    expect((await fresh.json()).secret).not.toBe((await pending.json()).secret);
  } finally {
    await context.close();
  }
});
