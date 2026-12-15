// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// @ts-nocheck

/**
 * Accessibility checks for the library list and reading pane (spec 014,
 * FR-026, FR-027, FR-044, SC-007): axe (WCAG 2 A and AA) on the list, the pane
 * and every state, in light and dark, at 1440 and 390 px. Tag: @regression-a11y
 *
 * Needs ACCESSIBILITY_BASE_URL and the ACCESSIBILITY_ADMIN_* variables
 * (see tests/accessibility/RUN_TESTS.md).
 */

import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { createPrompt, deletePrompts, openPaneMenu, paneTitle } from '../e2e/helpers/library';
import { authenticatedAdminTest, navigateToProtectedRoute } from './fixtures/auth.js';

const test = authenticatedAdminTest;

const SIZES = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
];
const TITLE = `zza11y${Date.now().toString(36)} placeholders`;

async function expectNoViolations(page, state) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const found = results.violations.map((v) => ({
    id: v.id,
    nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
  }));
  expect(found, state).toEqual([]);
}

async function visit(page, path) {
  await navigateToProtectedRoute(page, path);
  await page.waitForLoadState('networkidle');
}

for (const scheme of ['light', 'dark']) {
  for (const size of SIZES) {
    test.describe(`@regression-a11y library ${size.name}, ${scheme}`, () => {
      let promptId;

      test.beforeEach(async ({ authenticatedPage: page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width: size.width, height: size.height });
        await visit(page, '/');
        promptId = await createPrompt(page, TITLE, 'For [AUDIENCE] in a {TONE} voice.', {
          category: 'zza11y',
          tags: 'one,two,three,four',
        });
        await visit(page, '/');
      });

      test.afterEach(async ({ authenticatedPage: page }) => {
        await deletePrompts(page, [promptId]);
      });

      test('list, ticked rows and prompt', async ({ authenticatedPage: page }) => {
        await expectNoViolations(page, 'list');

        await expect(page.locator('.prompt-checkbox').first()).toBeHidden();
        await page.locator('#select-mode-btn').click();
        await page.locator(`.prompt-item[data-id="${promptId}"] .prompt-checkbox`).check();
        await expect(page.locator('#bulk-actions-toolbar')).toBeVisible();
        await expectNoViolations(page, 'ticked rows');
        await page.locator('#clear-selection-btn').click();

        // Firefox 159 segfaults when axe runs on a prompt opened by clicking its
        // row (#220), so the prompt is opened from its address instead.
        await visit(page, `/prompts/${promptId}`);
        await expect(paneTitle(page)).toHaveText(TITLE);
        await page.locator('#pane-placeholder-0').fill('testers');
        await expectNoViolations(page, 'prompt with a filled placeholder');

        await openPaneMenu(page);
        await expectNoViolations(page, 'actions menu');
      });

      test('not found, no results and an open skill', async ({ authenticatedPage: page }) => {
        await visit(page, '/prompts/999999999');
        await expect(page.locator('#reading-pane')).toHaveAttribute('data-pane-state', 'not-found');
        await expectNoViolations(page, 'not found');

        await visit(page, '/');
        const search = size.name === 'desktop' ? '#search-input' : '#search-input-mobile';
        if (size.name === 'phone') await page.locator('#filters-panel-toggle').click();
        await page.locator(search).fill('zz-no-such-prompt-zz');
        await expect(page.locator('#search-empty-state')).toBeVisible();
        await expectNoViolations(page, 'no results');

        // A skill opens in the pane (#155). Opened from its address, as above (#220).
        await visit(page, '/skills');
        const skillId = await page
          .locator('#prompts-list .prompt-item')
          .first()
          .getAttribute('data-id', { timeout: 2_000 })
          .catch(() => null);
        if (skillId) {
          await visit(page, `/skills/${skillId}`);
          await expect(page.locator('#reading-pane')).toHaveAttribute('data-pane-state', 'skill');
          await expectNoViolations(page, 'open skill');
        }
      });

      test('focus is visible on rows and pane controls', async ({ authenticatedPage: page }) => {
        const outline = () =>
          page.evaluate(() => {
            const style = getComputedStyle(document.activeElement);
            return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
          });
        const row = page.locator(`.prompt-item[data-id="${promptId}"] .row-link`);
        // Reached with the keyboard, so :focus-visible applies.
        await row.focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        await expect(row).toBeFocused();
        expect(await outline()).toEqual({ style: 'solid', width: 3 });

        await page.keyboard.press('Enter');
        await expect(page.locator('#reading-pane .pane-title')).toBeFocused();
        await page.keyboard.press('Tab');
        for (let step = 0; step < 4; step++) {
          const current = await outline();
          expect(current.style).not.toBe('none');
          await page.keyboard.press('Tab');
        }
      });
    });
  }
}
