// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect, test } from '@playwright/test';

const emailEnabled = process.env.E2E_PASSWORD_RESET_EMAIL_ENABLED === '1';

for (const colorScheme of ['light', 'dark'] as const) {
  test(`forgot password guides users on a narrow ${colorScheme} layout`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/auth/login');
    const link = page.getByRole('link', { name: 'Forgot password?' });
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('html')).toHaveClass(
      colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/
    );

    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-size', '36px');

    if (emailEnabled) {
      const email = page.getByRole('textbox', { name: 'Email' });
      await email.fill('unknown@example.invalid');
      const submit = page.getByRole('button', { name: 'Send Reset Link' });
      await expect(submit).toBeEnabled();
      await page.keyboard.press('Tab');
      await expect(submit).toBeFocused();
      await page.keyboard.press('Enter');
      const confirmation = page.locator('#success-message');
      await expect(confirmation).toBeFocused();
      const heading = confirmation.getByRole('heading', { name: 'Check your email' });
      await expect(heading).toBeVisible();
      await expect(heading).toHaveCSS('font-size', '18px');
      await expect(confirmation.locator('p').first()).toHaveCSS('font-size', '14px');
      await expect(confirmation).toHaveAttribute('role', 'status');
    } else {
      await expect(page.getByRole('textbox', { name: 'Email' })).toHaveCount(0);
      await expect(page.getByText('Email recovery is disabled', { exact: false })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Operator recovery guide' })).toBeVisible();
    }

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360
    );
    await page.getByRole('link', { name: 'Back to sign in' }).press('Enter');
    await expect(page).toHaveURL(/\/auth\/login$/);
  });
}

test('operator-issued password requires a change before app access', async ({ page }) => {
  await page.goto('/auth/login');
  await page.locator('#username-or-email').fill('e2e_password_recovery');
  await page.locator('#password').fill('E2e-Temporary-Password123!');
  await page.locator('#login-form button[type=submit]').click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-size', '36px');
  const changeForm = page.locator('#temporary-password-form');
  await expect(changeForm.getByRole('heading')).toHaveText('Change your temporary password');
  await expect(changeForm.getByLabel('Temporary password')).toBeFocused();
  expect((await page.request.get('/api/auth/me')).status()).toBe(403);
  await changeForm.getByLabel('Temporary password').fill('E2e-Temporary-Password123!');
  await changeForm.getByLabel('New Password', { exact: true }).fill('E2e-Changed-Password123!');
  await changeForm.getByLabel('Confirm New Password').fill('E2e-Changed-Password123!');
  await changeForm.getByRole('button', { name: 'Change password' }).press('Enter');

  await expect(page.getByText('Password changed. Sign in with your new password.')).toBeVisible();
  expect((await page.request.get('/api/auth/me')).status()).toBe(401);
  await page.locator('#username-or-email').fill('e2e_password_recovery');
  await page.locator('#password').fill('E2e-Changed-Password123!');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page).toHaveURL(/\/$/);
});

test('reset link can be opened twice before changing the password', async ({ page }) => {
  const link = '/auth/reset-password#token=synthetic-e2e-recovery-link';
  for (let attempt = 0; attempt < 2; attempt++) {
    // Navigate anew so the browser runs the reset form initialization both times.
    await page.goto('/auth/login');
    const response = await page.goto(link);
    expect(response?.headers()['referrer-policy']).toBe('no-referrer');
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-size', '36px');
    await expect(page.locator('#reset-password-form button[type=submit]')).toBeEnabled();
    await expect(page).toHaveURL(/\/auth\/reset-password$/);
  }
  await page.locator('#password').fill('E2e-Changed-Email-Password123!');
  await page.locator('#confirm-password').fill('E2e-Changed-Email-Password123!');
  await page.locator('#reset-password-form button[type=submit]').press('Enter');
  await expect(page.locator('#success-message')).toBeVisible();
  await page.goto('/auth/login');
  await page.locator('#username-or-email').fill('e2e_email_recovery');
  await page.locator('#password').fill('E2e-Changed-Email-Password123!');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page).toHaveURL(/\/$/);
});

test('password recovery guidance uses the selected language', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'fr'));
  await page.goto('/auth/forgot-password');
  await expect(page.getByRole('link', { name: 'Retour à la connexion' })).toBeVisible();
  if (!emailEnabled) {
    await expect(
      page.getByRole('link', { name: 'Guide de récupération pour les administrateurs' })
    ).toBeVisible();
  }
});
