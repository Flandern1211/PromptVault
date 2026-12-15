// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { adminCredentials, login, test } from '../e2e/fixtures/auth';
import { pane, promptAction } from '../e2e/helpers/library';

// Refresh rotates this session's tokens, so use a separate login.
test.use({ storageState: { cookies: [], origins: [] } });

test('creates, versions, restores and discards edits to a prompt', async ({ page }) => {
  const originalTitle = `Lifecycle ${randomUUID()}`;
  const updatedTitle = `${originalTitle} revised`;
  const originalContent = 'Summarize the meeting in three bullet points.';
  const updatedContent = 'Summarize the meeting and include action items.';
  const originalNote = 'Add meeting summary';
  const updatedNote = 'Ask for action items';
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

  const context = page.context();
  const accessToken = (await context.cookies()).find((cookie) => cookie.name === 'access_token');
  expect(accessToken).toBeDefined();
  await context.addCookies([{ ...accessToken!, value: 'stale' }]);
  const historyChallenge = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith('/versions') && response.status() === 401
  );
  const refresh = page.waitForResponse(
    (response) => response.url().endsWith('/api/auth/refresh') && response.ok()
  );
  const reading = pane(page);
  await reading.getByRole('button', { name: 'History', exact: true }).click();
  await Promise.all([historyChallenge, refresh]);
  const history = reading.getByRole('region', { name: 'Version history', exact: true });
  const originalVersion = history.getByRole('button', { name: new RegExp(originalNote) });
  const updatedVersion = history.getByRole('button', { name: new RegExp(updatedNote) });
  await expect(history.locator('[data-version-id]')).toHaveCount(2);
  await expect(updatedVersion).toHaveAttribute('aria-pressed', 'true');
  const diff = reading.getByRole('region', { name: 'Snapshot changes', exact: true });
  await expect(diff.locator('del').filter({ hasText: 'in three bullet point' })).toBeVisible();
  await expect(diff.locator('ins').filter({ hasText: 'and include action item' })).toBeVisible();

  await originalVersion.click();
  await expect(originalVersion).toHaveAttribute('aria-pressed', 'true');
  const historyUrl = page.url();
  await page.locator('#account-menu-btn').click();
  await page.locator('#account-menu [data-lang="fr"]').click();
  await expect(reading.getByRole('button', { name: 'Historique', exact: true })).toBeVisible();
  await expect(
    reading.getByRole('heading', { name: 'Modifications dans la version 1' })
  ).toBeVisible();
  await expect(page).toHaveURL(historyUrl);
  await page.locator('#account-menu-btn').click();
  await page.locator('#account-menu [data-lang="en"]').click();
  await diff.getByRole('button', { name: 'Restore this version', exact: true }).click();
  await expect(diff.getByRole('heading', { name: 'Restore version 1?' })).toBeVisible();
  await expect(diff).toContainText('creates a new version');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await diff.getByRole('button', { name: 'Restore version 1', exact: true }).click();
  const restored = history.getByRole('button', { name: /Version 3.*Restored version 1/ });
  await expect(restored).toHaveAttribute('aria-pressed', 'true');
  await expect(diff.getByRole('heading', { name: 'Changes in version 3' })).toBeVisible();
  await reading.getByRole('button', { name: 'Prompt', exact: true }).click();
  await expect(reading.locator('.pane-content')).toHaveText(originalContent);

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
