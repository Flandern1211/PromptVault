// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { adminCredentials, login, test } from '../e2e/fixtures/auth';
import { openPaneMenu, pane, promptAction } from '../e2e/helpers/library';

// Refresh rotates this session's tokens, so use a separate login.
test.use({ storageState: { cookies: [], origins: [] } });

test('creates, versions, restores and discards edits to a prompt', async ({ page }) => {
  const originalTitle = `Lifecycle ${randomUUID()}`;
  const updatedTitle = `${originalTitle} revised`;
  const originalContent = 'Summarize the meeting in three bullet points.';
  const updatedContent = 'Summarize the meeting and include action items.';
  const originalNote = 'Add meeting summary';
  const updatedNote = 'Ask for action items';
  const restoreNote = 'Restore the original summary';
  const editor = page.locator('#prompt-editor');
  const title = page.locator('#prompt-title');
  const content = page.locator('#prompt-content');
  const note = page.locator('#commit-message');
  const save = editor.getByRole('button', { name: 'Save', exact: true });
  const card = (name: string) => page.locator(`.prompt-item[data-nav-label="${name}"]`);

  await login(page, adminCredentials);
  await page.locator('#new-menu-btn').click();
  await page.locator('#new-prompt-btn').click();
  await expect(page).toHaveURL(/\/prompts\/new$/);
  await page.reload();
  await expect(editor).toBeVisible();
  await expect(page.locator('#library-sidebar')).toHaveAttribute('inert', '');
  await expect(page.locator('#library-list-column')).toHaveAttribute('inert', '');
  await expect(page.locator('#new-menu-btn')).toBeDisabled();
  const tagsInput = page.locator('#prompt-tags-input');
  await expect(tagsInput).toHaveAccessibleName(/tags/i);
  await page.locator('label[for="prompt-tags-input"]').click();
  await expect(tagsInput).toBeFocused();
  await title.fill(originalTitle);
  await content.fill(originalContent);
  await note.fill(originalNote);
  await save.click();
  await expect(editor).toBeHidden();
  await expect(card(originalTitle)).toBeVisible();
  await expect(page).toHaveURL(/\/prompts\/\d+$/);
  await expect(pane(page).locator('.pane-content')).toHaveText(originalContent);
  await expect(
    page.locator('[data-notification-type="success"]').getByText('Saved', { exact: true })
  ).toBeVisible();
  const readUrl = page.url();

  await promptAction(page, originalTitle, '.edit-btn');
  await expect(page).toHaveURL(`${readUrl}/edit`);
  await page.reload();
  await expect(title).toHaveValue(originalTitle);
  await expect(content).toHaveValue(originalContent);
  await title.fill(updatedTitle);
  await content.fill(updatedContent);
  await note.fill(updatedNote);
  await page.locator('#account-menu-btn').click();
  await page.locator('#account-menu [data-lang="fr"]').click();
  await editor.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(
    page.locator('[data-notification-type="success"]').getByText('Enregistré', { exact: true })
  ).toBeVisible();
  await page.locator('#account-menu-btn').click();
  await page.locator('#account-menu [data-lang="en"]').click();
  await expect(editor).toBeHidden();
  const updatedCard = card(updatedTitle);
  await expect(updatedCard).toBeVisible();
  await expect(page).toHaveURL(readUrl);
  await expect(pane(page).locator('.pane-content')).toHaveText(updatedContent);
  await expect(card(originalTitle)).toHaveCount(0);

  await openPaneMenu(page);
  const context = page.context();
  const accessToken = (await context.cookies()).find((cookie) => cookie.name === 'access_token');
  expect(accessToken).toBeDefined();
  await context.addCookies([{ ...accessToken!, value: 'stale' }]);
  const historyChallenge = page.waitForResponse(
    (response) => response.url().endsWith('/versions') && response.status() === 401
  );
  const refresh = page.waitForResponse(
    (response) => response.url().endsWith('/api/auth/refresh') && response.ok()
  );
  await pane(page).locator('.history-btn').click();
  await Promise.all([historyChallenge, refresh]);
  const history = page.locator('#version-history-modal');
  const originalVersion = history.locator('.version-item').filter({ hasText: originalNote });
  const updatedVersion = history.locator('.version-item').filter({ hasText: updatedNote });
  await expect(history.locator('.version-item')).toHaveCount(2);
  await expect(updatedVersion).toBeVisible();
  await originalVersion.getByRole('button', { name: 'Select', exact: true }).click();
  await updatedVersion.getByRole('button', { name: 'Select', exact: true }).click();
  await history.locator('#compare-versions-btn').click();
  const diff = page.locator('#diff-view');
  await expect(diff).toContainText('in three bullet point');
  await expect(diff).toContainText('and include action item');
  await page.locator('#close-diff-btn').click();

  await originalVersion.getByRole('button', { name: 'Revert', exact: true }).click();
  await page.locator('#revert-commit-message').fill(restoreNote);
  await page.locator('#confirm-revert-btn').click();
  await expect(history.getByText(restoreNote, { exact: true })).toBeVisible();
  await history.getByRole('button', { name: 'Close', exact: true }).last().click();

  await promptAction(page, originalTitle, '.edit-btn');
  await expect(content).toHaveValue(originalContent);
  await expect(page).toHaveURL(`${readUrl}/edit`);
  await content.fill('An unsaved draft');
  await page.locator('#cancel-btn-edit-modal').click();
  const discard = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(editor).toBeHidden();

  await expect(page).toHaveURL(readUrl);

  // The prompt's address brings the pane back after a reload.
  await page.reload();
  await promptAction(page, originalTitle, '.edit-btn');
  await expect(content).toHaveValue(originalContent);
});
