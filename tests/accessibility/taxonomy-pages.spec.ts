// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// @ts-nocheck

/**
 * Whole-page axe scan (WCAG 2 A and AA) of the Organize, Manage categories and
 * Manage tags pages, at desktop and phone width. Regression cover for the
 * option-role rows and the unfocusable scrollable lists (#182).
 *
 * Needs ACCESSIBILITY_BASE_URL and the ACCESSIBILITY_ADMIN_* variables (see
 * tests/accessibility/RUN_TESTS.md).
 */

import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { authenticatedAdminTest, navigateToProtectedRoute } from './fixtures/auth.js';

const test = authenticatedAdminTest;

// Rows and lists only exist when there is data, so seed some first (409 = already there).
async function seed(page) {
  for (const [url, names] of [
    ['/api/categories', ['a11y-cat-1', 'a11y-cat-2']],
    ['/api/tags', ['a11y-tag-1', 'a11y-tag-2']],
  ]) {
    for (const name of names) {
      const response = await page.request.post(url, { data: { name } });
      expect([200, 201, 409]).toContain(response.status());
    }
  }
}

const PAGES = ['/organize', '/manage-categories', '/manage-tags'];
const VIEWPORTS = [
  { name: '1280 px', width: 1280, height: 900 },
  { name: '390 px', width: 390, height: 844 },
];

for (const path of PAGES) {
  for (const viewport of VIEWPORTS) {
    test(`${path} has no axe violations at ${viewport.name}`, async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await navigateToProtectedRoute(page, path);
      await seed(page);
      await page.reload();
      await page.waitForLoadState('networkidle');
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(
        results.violations.map(
          (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`
        )
      ).toEqual([]);
    });
  }
}
