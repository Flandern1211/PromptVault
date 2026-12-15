// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { test } from '../e2e/fixtures/auth';
import { openPrompt, pane, promptAction } from '../e2e/helpers/library';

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

  await page.goto('/');
  await page.locator('#new-menu-btn').click();
  await page.locator('#new-prompt-btn').click();
  const tagsInput = page.locator('#prompt-tags-input');
  await expect(tagsInput).toHaveAccessibleName(/tags/i);
  await page.locator('label[for="prompt-tags-input"]').click();
  await expect(tagsInput).toBeFocused();
  await title.fill(originalTitle);
  await content.fill(originalContent);
  const versionOptions = page.locator('#prompt-version-options');
  if (!(await versionOptions.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await versionOptions.locator('summary').click();
  }
  await note.fill(originalNote);
  await save.click();
  await expect(editor).toBeHidden();
  await expect(card(originalTitle)).toBeVisible();

  await promptAction(page, originalTitle, '.edit-btn');
  await title.fill(updatedTitle);
  await content.fill(updatedContent);
  if (
    !(await page
      .locator('#prompt-version-options')
      .evaluate((el) => (el as HTMLDetailsElement).open))
  ) {
    await page.locator('#prompt-version-options summary').click();
  }
  await note.fill(updatedNote);
  await save.click();
  await expect(editor).toBeHidden();
  const updatedCard = card(updatedTitle);
  await expect(updatedCard).toBeVisible();
  await openPrompt(page, updatedTitle);
  await expect(pane(page).locator('.pane-content')).toHaveText(updatedContent);
  await expect(card(originalTitle)).toHaveCount(0);

  await promptAction(page, updatedTitle, '.history-btn');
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
  await content.fill('An unsaved draft');
  await page.locator('#cancel-btn-edit-modal').click();
  const discard = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(editor).toBeHidden();

  // The prompt's address brings the pane back after a reload.
  await page.reload();
  await promptAction(page, originalTitle, '.edit-btn');
  await expect(content).toHaveValue(originalContent);
});
