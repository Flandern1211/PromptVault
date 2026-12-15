// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect, type Page, type Locator } from '@playwright/test';
import { test } from './fixtures/auth';
import { openPaneMenu, openPrompt, pane, searchLibrary } from './helpers/library';

async function openNewPromptForm(page: Page): Promise<void> {
  // The shell's New menu is visible at every width.
  await page.locator('#new-menu-btn').click();
  await page.locator('#new-prompt-btn').click();
  await expect(page.locator('#prompt-editor')).toBeVisible();
}

async function createPrompt(page: Page, title: string, content: string): Promise<void> {
  await page.goto('/', { waitUntil: 'networkidle' });
  await openNewPromptForm(page);
  await page.locator('#prompt-title').fill(title);
  await page.locator('#prompt-content').fill(content);
  await page.locator('#prompt-form button[type="submit"]').click();
  await expect(page.locator('#prompt-editor')).toBeHidden();
}

/** Finds a prompt by title (the list is paginated) and opens it in the pane. */
async function findPrompt(page: Page, title: string): Promise<Locator> {
  await searchLibrary(page, title);
  await openPrompt(page, title);
  return pane(page);
}

async function readClipboard(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

// Clipboard read/write permission grants (and reliable navigator.clipboard.readText()
// in a headless automation context) are only supported by Playwright's Chromium-based
// CDP driver — WebKit here (used by the mobile/iPhone 14/Pixel 7 e2e projects) cannot
// grant clipboard-write, so these clipboard-content assertions run on chromium only.
test.describe('Dynamic prompt placeholders', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Requires Chromium clipboard grants');

  test.beforeEach(async ({ context, page }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  });

  test('filling in all placeholder fields produces fully substituted clipboard text', async ({
    page,
  }) => {
    const title = `Placeholder Test ${Date.now()}`;
    const content =
      'Your task is to create a [DURATION] [TYPE OF PRESENTATION] titled "[INSERT PRESENTATION TITLE]".';
    await createPrompt(page, title, content);

    const reading = await findPrompt(page, title);
    const form = reading.locator('.pane-placeholders');
    const labels = form.locator('label');
    await expect(labels).toHaveCount(3);
    await expect(labels.nth(0)).toHaveText('DURATION');
    await expect(labels.nth(1)).toHaveText('TYPE OF PRESENTATION');
    await expect(labels.nth(2)).toHaveText('INSERT PRESENTATION TITLE');

    await form.locator('input').nth(0).fill('1 hour');
    await form.locator('input').nth(1).fill('Sales');
    await form.locator('input').nth(2).fill('How to build an app');
    const expected = 'Your task is to create a 1 hour Sales titled "How to build an app".';
    await expect(reading.locator('.pane-content')).toHaveText(expected);
    await reading.locator('.copy-btn').click();

    await expect(page.locator('#placeholder-fill-modal')).toHaveCount(0);
    expect(await readClipboard(page)).toBe(expected);
  });

  test('prompt with no placeholders copies immediately with no fields', async ({ page }) => {
    const title = `No Placeholder Test ${Date.now()}`;
    const content = 'This prompt has no dynamic tokens at all.';
    await createPrompt(page, title, content);

    const reading = await findPrompt(page, title);
    await expect(reading.locator('.pane-placeholders')).toHaveCount(0);
    await reading.locator('.copy-btn').click();

    expect(await readClipboard(page)).toBe(content);
  });

  test('leaving all fields blank copies the raw unchanged content', async ({ page }) => {
    const title = `Blank Fields Test ${Date.now()}`;
    const content = 'Say hello to [NAME] from {CITY}.';
    await createPrompt(page, title, content);

    const reading = await findPrompt(page, title);
    await reading.locator('.copy-btn').click();

    expect(await readClipboard(page)).toBe(content);
  });

  test('leaving one field blank among several keeps only that token literal', async ({ page }) => {
    const title = `Partial Fields Test ${Date.now()}`;
    const content = 'Say hello to [NAME] from {CITY}.';
    await createPrompt(page, title, content);

    const reading = await findPrompt(page, title);
    // Leave the second field (CITY) blank.
    await reading.locator('.pane-placeholders input').nth(0).fill('Alice');
    await reading.locator('.copy-btn').click();

    expect(await readClipboard(page)).toBe('Say hello to Alice from {CITY}.');
  });

  test('editing a prompt to change its placeholders updates the field set', async ({ page }) => {
    const title = `Edit Placeholder Test ${Date.now()}`;
    await createPrompt(page, title, 'Original with [ALPHA] token.');

    const reading = await findPrompt(page, title);
    await openPaneMenu(page);
    await reading.locator('.edit-btn').click();
    await expect(page.locator('#prompt-editor')).toBeVisible();

    await page.locator('#prompt-content').fill('Updated with [BETA] and [GAMMA] tokens.');
    await page.locator('#prompt-form button[type="submit"]').click();
    await expect(page.locator('#prompt-editor')).toBeHidden();

    const labels = reading.locator('.pane-placeholders label');
    await expect(labels).toHaveCount(2);
    await expect(labels.nth(0)).toHaveText('BETA');
    await expect(labels.nth(1)).toHaveText('GAMMA');
  });
});

test('version history shows no placeholder fields even with placeholder tokens', async ({
  page,
}) => {
  const title = `Version History Placeholder Test ${Date.now()}`;
  await createPrompt(page, title, 'Say hello to [NAME].');

  const reading = pane(page);
  await expect(reading.locator('.pane-title')).toHaveText(title);
  await reading.getByRole('button', { name: 'History', exact: true }).click();
  await expect(reading.getByRole('region', { name: 'Snapshot changes' })).toContainText('[NAME]');
  await expect(reading.locator('.pane-placeholders, input[id^="pane-"]')).toHaveCount(0);
});
