// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { createRegularUser, login, test } from '../e2e/fixtures/auth';
import { openPaneMenu, openPrompt, pane, paneTitle, promptAction } from '../e2e/helpers/library';

test('shares a private prompt, changes read access to edit, and revokes it', async ({
  page,
  browser,
  baseURL,
}) => {
  const reader = await createRegularUser(page);
  const title = `Share ${randomUUID()}`;
  const searchWord = 'ephemerides';
  const prompt = (target: Page) => target.locator(`.prompt-item[data-nav-label="${title}"]`);

  await page.goto('/');
  await page.locator('#new-menu-btn').click();
  await page.locator('#new-prompt-btn').click();
  await page.locator('#prompt-title').fill(title);
  await page.locator('#prompt-content').fill(`Find tonight's ephemerides.`);
  await page.locator('#prompt-form').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(prompt(page)).toBeVisible();

  const readerContext = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
  });
  try {
    const readerPage = await readerContext.newPage();
    await login(readerPage, reader);
    await expect(readerPage.locator('#search-input')).toBeVisible();
    await expect(prompt(readerPage)).toHaveCount(0);
    await readerPage.locator('#search-input').fill(searchWord);
    await expect(readerPage.getByText(`No results for “${searchWord}”`)).toBeVisible();
    await expect(prompt(readerPage)).toHaveCount(0);

    const shareDialog = page.getByRole('dialog', { name: `Share “${title}”` });
    await promptAction(page, title, '.share-btn');
    await shareDialog.getByRole('combobox', { name: /search by username/i }).fill(reader.username);
    await shareDialog.getByRole('option', { name: reader.username, exact: true }).click();
    await shareDialog.locator('#share-modal-permission-select').selectOption('read');
    await shareDialog.getByRole('button', { name: 'Grant access', exact: true }).click();
    await expect(shareDialog).toBeHidden();

    await readerPage.goto('/shared');
    const sharedPrompt = prompt(readerPage);
    await expect(sharedPrompt).toBeVisible();
    await openPrompt(readerPage, title);
    const promptPath = new URL(readerPage.url()).pathname;
    await pane(readerPage).getByRole('button', { name: 'History', exact: true }).click();
    const timeline = pane(readerPage).getByRole('region', { name: 'Version history', exact: true });
    await expect(timeline.getByRole('button', { name: /^Version 1/ })).toBeVisible();
    for (const action of ['.edit-btn', '.delete-btn', '.share-btn', '.favorite-btn']) {
      await expect(pane(readerPage).locator(action)).toHaveCount(0);
    }

    await promptAction(page, title, '.share-btn');
    const grant = shareDialog.getByRole('listitem').filter({ hasText: reader.username });
    await expect(grant).toContainText('Can view');
    await readerPage.goto(`${promptPath}/edit`);
    await expect(readerPage).toHaveURL(new URL(promptPath, readerPage.url()).href);
    await expect(readerPage.locator('#prompt-editor')).toBeHidden();

    await shareDialog.getByRole('combobox', { name: /search by username/i }).fill(reader.username);
    await shareDialog.getByRole('option', { name: reader.username, exact: true }).click();
    await shareDialog.locator('#share-modal-permission-select').selectOption('edit');
    await shareDialog.getByRole('button', { name: 'Grant access', exact: true }).click();
    await expect(shareDialog).toBeHidden();

    await readerPage.reload();
    await openPaneMenu(readerPage);
    await pane(readerPage).locator('.edit-btn').click();
    await expect(readerPage).toHaveURL(/\/shared\/prompts\/\d+\/edit$/);
    await readerPage.locator('#prompt-content').fill('Edited by a grantee.');
    const editor = readerPage.locator('#prompt-editor');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(pane(readerPage).locator('.pane-content')).toHaveText('Edited by a grantee.');

    await pane(readerPage).getByRole('button', { name: 'History', exact: true }).click();
    await timeline.getByRole('button', { name: /^Version 1/ }).click();
    const diff = pane(readerPage).getByRole('region', { name: 'Snapshot changes', exact: true });
    const restore = diff.getByRole('button', { name: 'Restore this version', exact: true });
    await expect(restore).toBeVisible();
    const historyUrl = readerPage.url();
    await promptAction(page, title, '.share-btn');
    await shareDialog.getByRole('combobox', { name: /search by username/i }).fill(reader.username);
    await shareDialog.getByRole('option', { name: reader.username, exact: true }).click();
    await shareDialog.locator('#share-modal-permission-select').selectOption('read');
    await shareDialog.getByRole('button', { name: 'Grant access', exact: true }).click();
    await readerPage.reload();
    await expect(readerPage).toHaveURL(historyUrl);
    await expect(diff.getByRole('heading', { name: 'Changes in version 1' })).toBeVisible();
    await expect(restore).toHaveCount(0);

    await promptAction(page, title, '.share-btn');
    await shareDialog.getByRole('combobox', { name: /search by username/i }).fill(reader.username);
    await shareDialog.getByRole('option', { name: reader.username, exact: true }).click();
    await shareDialog.locator('#share-modal-permission-select').selectOption('edit');
    await shareDialog.getByRole('button', { name: 'Grant access', exact: true }).click();
    await readerPage.reload();
    await restore.click();
    await diff.getByRole('button', { name: 'Restore version 1', exact: true }).click();
    await expect(
      timeline.getByRole('button', { name: /Version 3.*Restored version 1/ })
    ).toHaveAttribute('aria-pressed', 'true');

    await promptAction(page, title, '.share-btn');
    await grant.getByRole('button', { name: 'Revoke', exact: true }).click();
    await expect(grant).toHaveCount(0);

    await readerPage.reload();
    await expect(readerPage.getByText('Nothing has been shared with you yet.')).toBeVisible();
    await expect(sharedPrompt).toHaveCount(0);

    // The prompt's own address gives nothing away once access is revoked.
    await readerPage.goto(promptPath);
    await expect(pane(readerPage)).toHaveAttribute('data-pane-state', 'not-found');
    await expect(paneTitle(readerPage)).not.toHaveText(title);
  } finally {
    await readerContext.close();
  }
});
