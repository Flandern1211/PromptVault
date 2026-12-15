// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect, type Page } from '@playwright/test';
import { test } from '../e2e/fixtures/auth';
import { navigateToProtectedRoute } from '../accessibility/fixtures/auth.js';

const discardDialogName = 'Discard unsaved changes?';

async function openEditor(page: Page): Promise<void> {
  await page.locator('#new-menu-btn').click();
  await page.locator('#new-prompt-btn').click();
  await expect(page.locator('#prompt-editor')).toBeVisible();
}

function discardDialog(page: Page) {
  return page.getByRole('dialog', { name: discardDialogName });
}

test.beforeEach(async ({ authenticatedPage: page }) => {
  await navigateToProtectedRoute(page, '/');
  await expect(page.locator('#new-menu-btn')).toHaveAttribute('aria-expanded', 'false');
});

test('list and sidebar filters are inert during editing', async ({
  authenticatedPage: page,
}) => {
  await openEditor(page);
  await page.locator('#prompt-title').fill('Unfinished title');
  for (const id of ['library-sidebar', 'library-list-column', 'library-filters-panel']) {
    await expect(page.locator(`#${id}`)).toHaveAttribute('inert', '');
  }
  await expect(page.locator('#prompt-title')).toHaveValue('Unfinished title');
});

const exitActions = {
  Escape: (page: Page) => page.keyboard.press('Escape'),
  Cancel: (page: Page) => page.locator('#cancel-btn-edit-modal').click(),
  Back: (page: Page) => page.goBack(),
};

for (const [exit, leave] of Object.entries(exitActions)) {
  test(`${exit} gives the user a choice and keeps Back usable`, async ({
    authenticatedPage: page,
  }) => {
    await openEditor(page);
    const body = page.locator('#prompt-content');
    await body.fill('Unfinished body');

    await leave(page);
    await discardDialog(page).getByRole('button', { name: 'Keep editing' }).click();
    await expect(body).toHaveValue('Unfinished body');

    await leave(page);
    await discardDialog(page).getByRole('button', { name: 'Discard changes' }).click();
    await expect(page.locator('#prompt-editor')).toBeHidden();
    await expect.poll(() => page.evaluate(() => history.state?.modal)).toBeUndefined();
  });
}

test('at 390 px the editor fills the screen with Save and Cancel in view', async ({
  authenticatedPage: page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page);
  const editor = page.locator('#prompt-editor');
  await expect(editor.getByRole('button', { name: 'Save', exact: true })).toBeInViewport();
  await expect(editor.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
  await expect(page.locator('#new-menu-btn')).toBeHidden();
  await expect(page.locator('#library-list-column')).toBeHidden();
  expect(await editor.boundingBox()).toMatchObject({ x: 0, y: 0, width: 390, height: 844 });
});

test('reload warns before discarding a draft', async ({ authenticatedPage: page }) => {
  await openEditor(page);
  const title = page.locator('#prompt-title');
  await title.fill('Draft before reload');
  const dialog = page.waitForEvent('dialog');
  const reload = page.reload();
  const warning = await dialog;
  expect(warning.type()).toBe('beforeunload');
  await warning.accept();
  await reload;
  await expect(page).toHaveURL(/\/prompts\/new$/);
  await expect(title).toBeVisible();
  await expect(title).toHaveValue('');
});

test('closing a tab warns about a draft', async ({ authenticatedPage: page }) => {
  await openEditor(page);
  const title = page.locator('#prompt-title');
  await title.fill('Draft before tab close');
  const dialog = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  const warning = await dialog;
  await warning.dismiss();
  expect(warning.type()).toBe('beforeunload');
  await expect(title).toHaveValue('Draft before tab close');
});

test('an unchanged editor and a successfully saved editor close silently', async ({
  authenticatedPage: page,
}) => {
  const editor = page.locator('#prompt-editor');
  await openEditor(page);
  await page.locator('#cancel-btn-edit-modal').click();
  await expect(editor).toBeHidden();
  await expect(discardDialog(page)).toHaveCount(0);

  await page.route(/\/api\/prompts$/, (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({ status: 201, json: { success: true, prompt_id: 1 } });
    }
    return route.fallback();
  });
  await openEditor(page);
  await page.locator('#prompt-title').fill('Saved prompt');
  await page.locator('#prompt-content').fill('Saved body');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(discardDialog(page)).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
    )
    .toBe(true);
});

test('changes made during a save stay in the editor', async ({ authenticatedPage: page }) => {
  let finishSave!: () => void;
  const savePending = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  await page.route(/\/api\/prompts$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await savePending;
    await route.fulfill({ status: 201, json: { success: true, prompt_id: 123 } });
  });

  await openEditor(page);
  const title = page.locator('#prompt-title');
  await title.fill('Initial title');
  await page.locator('#prompt-content').fill('Saved body');
  const request = page.waitForRequest(
    (req) => req.method() === 'POST' && new URL(req.url()).pathname === '/api/prompts'
  );
  try {
    await page.locator('#prompt-form button[type=submit]').click();
    await request;
    await title.fill('Title changed during save');
  } finally {
    finishSave();
  }

  await expect(page.locator('#prompt-form')).toHaveAttribute('data-id', '123');
  await expect(title).toHaveValue('Title changed during save');
  await page.locator('#cancel-btn-edit-modal').click();
  await expect(discardDialog(page)).toBeVisible();
  await discardDialog(page).getByRole('button', { name: 'Keep editing' }).click();
});
