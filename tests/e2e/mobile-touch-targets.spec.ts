// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect } from '@playwright/test';
import { test } from './fixtures/auth';
import { firstPromptRow, openFirstPrompt, openPaneMenu, pane } from './helpers/library';

const MIN_TOUCH_TARGET = 44;

test.describe('Mobile touch target sizing (SC-002)', () => {
  test('header hamburger, search and New triggers are >= 44x44px', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    for (const selector of ['#mobile-menu-toggle', '#mobile-search-toggle', '#new-menu-btn']) {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} should have a bounding box`).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
      expect(box!.height).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
    }
  });

  test('drawer close button is >= 44x44px', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('#mobile-menu-toggle').click();

    const box = await page.locator('#sidebar-close').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
    expect(box!.height).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
  });

  test('drawer navigation links meet the minimum height', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('#mobile-menu-toggle').click();

    const drawer = page.locator('#mobile-sidebar');
    for (const label of ['Library', 'Skills', 'Import/Export', 'Backups']) {
      const box = await drawer.getByRole('link', { name: label }).boundingBox();
      expect(box, `${label} should have a bounding box`).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
    }
  });

  test('compact bar controls are >= 44px high on pages outside the library', async ({ page }) => {
    await page.goto('/manage-tags', { waitUntil: 'networkidle' });

    for (const selector of ['#mobile-menu-toggle', '#new-menu-btn']) {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} should have a bounding box`).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
      expect(box!.height).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
    }
  });

  test('every drawer row, language button and Log out meet the minimum size', async ({ page }) => {
    for (const path of ['/', '/admin/sessions']) {
      await page.goto(path, { waitUntil: 'networkidle' });
      await page.locator('#mobile-menu-toggle').click();
      await expect(page.locator('#mobile-sidebar')).toBeVisible();

      const sizes = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll<HTMLElement>('#mobile-sidebar a, #mobile-sidebar button')
        ).map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30),
            width: rect.width,
            height: rect.height,
          };
        })
      );
      for (const size of sizes) {
        expect(size.height, `${path}: ${size.name} height`).toBeGreaterThanOrEqual(
          MIN_TOUCH_TARGET
        );
        expect(size.width, `${path}: ${size.name} width`).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
      }
    }
  });

  test('Filters panel toggle and Clear All Filters are >= 44px high', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    const toggle = page.locator('#filters-panel-toggle');
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox).not.toBeNull();
    expect(toggleBox!.height).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);

    await toggle.click();
    await page.locator('#categories-list-mobile li:not([data-category="all"])').first().click();
    await expect(page.locator('#clear-all-filters-btn-mobile')).toBeVisible();
    const clearBox = await page.locator('#clear-all-filters-btn-mobile').boundingBox();
    expect(clearBox).not.toBeNull();
    expect(clearBox!.height).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
  });

  test('list rows and their checkboxes are at least 44px', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    const firstRow = firstPromptRow(page);
    await expect(firstRow).toBeVisible();

    for (const selector of ['.row-link', '.row-check']) {
      const box = await firstRow.locator(selector).boundingBox();
      expect(box, `${selector} should have a bounding box`).not.toBeNull();
      expect(box!.width, selector).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
      expect(box!.height, selector).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
    }
  });

  test('full-screen prompt controls meet the minimum size', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await openFirstPrompt(page);

    for (const selector of [
      '.pane-back',
      '.favorite-btn',
      '.pane-menu-btn',
      '.copy-btn',
      '[data-pane-focus=history-tab]',
    ]) {
      const box = await pane(page).locator(selector).boundingBox();
      expect(box, `${selector} should have a bounding box`).not.toBeNull();
      expect(box!.width, selector).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
      expect(box!.height, selector).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
    }

    await openPaneMenu(page);
    for (const selector of ['.edit-btn', '.delete-btn']) {
      const box = await pane(page).locator(selector).boundingBox();
      expect(box!.height, selector).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
    }
  });
});
