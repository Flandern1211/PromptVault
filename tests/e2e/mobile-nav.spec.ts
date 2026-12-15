// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect } from '@playwright/test';
import { test } from './fixtures/auth';

test.describe('Mobile navigation drawer', () => {
  test('hamburger opens the unified drawer with the shell navigation', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    const toggle = page.locator('#mobile-menu-toggle');
    await expect(toggle).toBeVisible();
    await toggle.click();

    const drawer = page.locator('#mobile-sidebar');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Library' })).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Skills' })).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Import/Export' })).toBeVisible();
    expect(await toggle.getAttribute('aria-expanded')).toBe('true');
    // The shell drawer is the only #mobile-sidebar on the page.
    await expect(page.locator('#mobile-sidebar')).toHaveCount(1);
  });

  test('outside-tap closes the drawer', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('#mobile-menu-toggle').click();

    const drawer = page.locator('#mobile-sidebar');
    await expect(drawer).toBeVisible();
    await expect(drawer).not.toHaveAttribute('inert', '');

    await page.locator('#sidebar-backdrop').tap({ position: { x: 10, y: 400 } });

    await expect(drawer).toHaveAttribute('inert', '');
  });

  test('Escape key closes the drawer', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('#mobile-menu-toggle').click();

    const drawer = page.locator('#mobile-sidebar');
    await expect(drawer).toBeVisible();
    await expect(drawer).not.toHaveAttribute('inert', '');

    await page.keyboard.press('Escape');

    await expect(drawer).toHaveAttribute('inert', '');
  });

  test('close button closes the drawer', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('#mobile-menu-toggle').click();

    const drawer = page.locator('#mobile-sidebar');
    await expect(drawer).toBeVisible();
    await expect(drawer).not.toHaveAttribute('inert', '');

    await page.locator('#sidebar-close').click();

    await expect(drawer).toHaveAttribute('inert', '');
  });

  test('the compact bar carries the logo, search, New and the menu button', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    await expect(page.locator('header a[aria-label="PromptVault home"]')).toBeVisible();
    await expect(page.locator('#mobile-search-toggle')).toBeVisible();
    await expect(page.locator('#new-menu-btn')).toBeVisible();
    await expect(page.locator('#mobile-menu-toggle')).toBeVisible();
    // The desktop navigation is not exposed below 768 px; the drawer is the only navigation.
    await expect(page.locator('nav[aria-label="Primary"]')).toBeHidden();
    await expect(page.locator('#settings-menu-btn')).toBeHidden();
    await expect(page.locator('#account-menu-btn')).toBeHidden();
  });

  test('the unified drawer works on pages outside the library', async ({ page }) => {
    await page.goto('/manage-tags', { waitUntil: 'networkidle' });

    const toggle = page.locator('#mobile-menu-toggle');
    await toggle.click();
    const drawer = page.locator('#mobile-sidebar');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Categories & tags' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveAttribute('inert', '');
    await expect(toggle).toBeFocused();
  });

  test('the drawer carries the language group and Log out, and no filter controls', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('#mobile-menu-toggle').click();

    const drawer = page.locator('#mobile-sidebar');
    const group = drawer.getByRole('group', { name: 'Language' });
    await expect(group).toBeVisible();
    await expect(group.locator('button[aria-pressed="true"]')).toHaveCount(1);
    await expect(drawer.locator('#logout-btn-mobile')).toBeVisible();
    await expect(drawer.locator('input, [role="listbox"]')).toHaveCount(0);
  });

  test('following a drawer link loads the new page with the drawer closed', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('#mobile-menu-toggle').click();
    await page.locator('#mobile-sidebar').getByRole('link', { name: 'Categories & tags' }).click();
    await page.waitForURL('**/organize');

    await expect(page.locator('#mobile-sidebar')).toHaveAttribute('inert', '');
    await expect(page.locator('#mobile-menu-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  test('the drawer closes when the window grows to the desktop layout', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('#mobile-menu-toggle').click();
    await expect(page.locator('#mobile-sidebar')).toBeVisible();

    await page.setViewportSize({ width: 800, height: 800 });
    await expect(page.locator('#mobile-sidebar')).toBeHidden();
    await expect(page.locator('nav[aria-label="Primary"]')).toBeVisible();
  });

  for (const width of [320, 375, 425, 768]) {
    test(`no horizontal scroll on main content at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/', { waitUntil: 'networkidle' });

      const hasHorizontalScroll = await page.evaluate(() => {
        return document.documentElement.scrollWidth > document.documentElement.clientWidth;
      });

      expect(hasHorizontalScroll).toBe(false);
    });
  }
});
