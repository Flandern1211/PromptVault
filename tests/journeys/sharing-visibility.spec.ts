// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { createRegularUser, login, test } from '../e2e/fixtures/auth';
import { openPaneMenu, openPrompt, pane, paneTitle } from '../e2e/helpers/library';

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

    await expect(prompt(page).locator('.visibility-badge')).toHaveText(/Private/);
    await openPrompt(page, title);
    await pane(page).getByRole('button', { name: 'Sharing', exact: true }).click();
    const sharing = pane(page).getByRole('region', { name: 'Sharing', exact: true });
    const picker = sharing.getByRole('combobox', { name: /search by username/i });
    await expect(sharing.getByText('Type at least 2 characters.')).toBeVisible();
    await picker.fill(reader.username);
    await sharing.getByRole('option', { name: reader.username, exact: true }).click();
    await sharing.getByRole('button', { name: 'Grant access', exact: true }).click();
    await expect(prompt(page).locator('.visibility-badge')).toHaveText(/Shared with 1/);
    await expect(pane(page).locator('.visibility-badge')).toHaveText(/Shared with 1/);
    await page.locator('#account-menu-btn').click();
    await page.locator('#account-menu [data-lang="fr"]').click();
    await expect(prompt(page).locator('.visibility-badge')).toContainText('Partagé avec 1');
    await expect(pane(page).getByRole('region', { name: 'Partage', exact: true })).toBeVisible();
    await page.locator('#account-menu-btn').click();
    await page.locator('#account-menu [data-lang="en"]').click();
    await expect(sharing).toBeVisible();
    const grant = sharing.getByRole('listitem').filter({ hasText: reader.username });
    const permission = grant.getByRole('combobox', { name: `Permission for ${reader.username}` });
    const changePermission = async (value: 'read' | 'edit') => {
      const updated = page.waitForResponse(
        (response) => response.url().endsWith('/shares') && response.request().method() === 'POST'
      );
      await permission.selectOption(value);
      expect((await updated).status()).toBe(200);
    };

    await readerPage.goto('/shared');
    const sharedPrompt = prompt(readerPage);
    await expect(sharedPrompt).toContainText('Shared with 1');
    const id = await sharedPrompt.getAttribute('data-id');
    const detail = await page.request.get(`/api/prompts/${id}`);
    const { owner_name } = await detail.json();
    expect(owner_name).toBeTruthy();
    await expect(sharedPrompt).toContainText(owner_name);
    await openPrompt(readerPage, title);
    const promptPath = new URL(readerPage.url()).pathname;
    await pane(readerPage).getByRole('button', { name: 'Sharing', exact: true }).click();
    const readerSharing = pane(readerPage).getByRole('region', { name: 'Sharing', exact: true });
    await expect(readerSharing).toContainText(owner_name);
    await expect(readerSharing).toContainText('Can view');
    await expect(readerSharing.getByRole('combobox')).toHaveCount(0);
    await pane(readerPage).getByRole('button', { name: 'History', exact: true }).click();
    const timeline = pane(readerPage).getByRole('region', { name: 'Version history', exact: true });
    await expect(timeline.getByRole('button', { name: /^Version 1/ })).toBeVisible();
    for (const action of ['.edit-btn', '.delete-btn', '.share-btn', '.favorite-btn']) {
      await expect(pane(readerPage).locator(action)).toHaveCount(0);
    }

    await expect(permission).toHaveValue('read');
    await readerPage.goto(`${promptPath}/edit`);
    await expect(readerPage).toHaveURL(new URL(promptPath, readerPage.url()).href);
    await expect(readerPage.locator('#prompt-editor')).toBeHidden();

    await changePermission('edit');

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
    await changePermission('read');
    await readerPage.reload();
    await expect(readerPage).toHaveURL(historyUrl);
    await expect(diff.getByRole('heading', { name: 'Changes in version 1' })).toBeVisible();
    await expect(restore).toHaveCount(0);

    await changePermission('edit');
    await readerPage.reload();
    await restore.click();
    await diff.getByRole('button', { name: 'Restore version 1', exact: true }).click();
    await expect(
      timeline.getByRole('button', { name: /Version 3.*Restored version 1/ })
    ).toHaveAttribute('aria-pressed', 'true');

    await grant.getByRole('button', { name: 'Revoke', exact: true }).click();
    await expect(grant).toHaveCount(0);
    await expect(prompt(page).locator('.visibility-badge')).toHaveText(/Private/);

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
