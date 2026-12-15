// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { test } from '../e2e/fixtures/auth';
import { buildZip } from '../e2e/helpers/zip';
import { openPrompt, pane, promptAction } from '../e2e/helpers/library';

test.use({ viewport: { width: 1440, height: 900 } });

test('desktop library density, reader and editor use the phase 2 layout', async ({ page }) => {
  const title = `Desktop ${randomUUID()}`;
  await page.goto('/');
  await page.locator('#new-menu-btn').click();
  await page.locator('#new-prompt-btn').click();
  await expect(page.locator('#prompt-title')).toHaveCSS('font-size', '24px');
  await expect(page.locator('#prompt-content')).toHaveCSS('font-size', '16px');
  await expect(page.locator('#prompt-content')).toHaveCSS('font-family', /Outfit/);
  await page.locator('#prompt-title').fill(title);
  await page.locator('#prompt-content').fill('A readable desktop prompt with {{topic}}.');
  await page.keyboard.press('Control+s');

  const row = page.locator(`.prompt-item[data-nav-label="${title}"]`);
  await expect(row).toBeVisible();
  await openPrompt(page, title);
  await expect(pane(page).locator('.pane-content')).toHaveCSS('font-size', '16px');
  await expect(pane(page).locator('.pane-title')).toHaveCSS('font-size', '24px');
  await page.screenshot({ path: test.info().outputPath('desktop-library-light.png') });

  const density = page.locator('#library-density-toggle');
  await density.click();
  await expect(page.locator('#library-layout')).toHaveAttribute('data-density', 'compact');
  await expect(row.locator('.row-preview')).toBeHidden();
  await page.reload();
  await expect(page.locator('#library-layout')).toHaveAttribute('data-density', 'compact');
  await page.locator('#library-density-toggle').click();
  await expect(row.locator('.row-preview')).toBeVisible();

  await promptAction(page, title, '.history-btn');
  await expect(page.locator('#version-history-modal')).toBeVisible();
  await expect(page.locator('#version-history-modal > div')).toHaveCSS('border-radius', '12px');
});

test('desktop version comparison and sharing remain usable', async ({ page }) => {
  const title = `Compare ${randomUUID()}`;
  const editor = page.locator('#prompt-editor');
  const row = page.locator(`.prompt-item[data-nav-label="${title}"]`);
  await page.goto('/');
  await page.locator('#new-menu-btn').click();
  await page.locator('#new-prompt-btn').click();
  await page.locator('#prompt-title').fill(title);
  await page.locator('#prompt-content').fill('First desktop revision.');
  await page.locator('#prompt-form').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(row).toBeVisible();
  await promptAction(page, title, '.edit-btn');
  await page.locator('#prompt-content').fill('Second desktop revision.');
  await page.locator('#prompt-form').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(row).toBeVisible();

  await promptAction(page, title, '.history-btn');
  const history = page.locator('#version-history-modal');
  await expect(history.locator('.version-item')).toHaveCount(2);
  for (const item of await history.locator('.version-item').all()) {
    await item.getByRole('button', { name: 'Select', exact: true }).click();
  }
  await history.locator('#compare-versions-btn').click();
  await expect(page.locator('#diff-view')).toContainText('desktop revision');
  await expect(page.locator('#diff-view')).toHaveCSS('font-family', /JetBrains Mono/);
  await page.locator('#close-diff-btn').click();
  await history.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(history).toBeHidden();
  await expect(row).toBeVisible();

  await promptAction(page, title, '.share-btn');
  const share = page.getByRole('dialog', { name: `Share “${title}”` });
  await expect(share).toBeVisible();
  await expect(share.getByRole('combobox', { name: /search by username/i })).toHaveCSS(
    'font-size',
    '16px'
  );
});

test('desktop Skill detail uses the shared surface and readable instructions', async ({ page }) => {
  const name = `desktop-skill-${Date.now()}`;
  const archive = buildZip({
    [`${name}/SKILL.md`]: `---\nname: ${name}\ndescription: Desktop skill.\n---\n# Desktop skill\nFollow these instructions.\n`,
  });
  await page.goto('/');
  await page.locator('#new-menu-btn').click();
  await page.locator('#import-skill-btn').click();
  await page.locator('input[type="file"][name="archive"]').setInputFiles({
    name: `${name}.zip`,
    mimeType: 'application/zip',
    buffer: archive,
  });
  await page.locator('form.skill-archive-form button[type="submit"]').click();
  const detail = page.locator('.skill-detail-overlay');
  await expect(detail).toBeVisible();
  try {
    await expect(detail.locator('.skill-title')).toHaveCSS('font-size', '24px');
    await expect(detail.locator('.skill-instructions')).toHaveCSS('font-size', '16px');
    await expect(detail.locator('.skill-detail-panel')).toHaveCSS('border-radius', '12px');
  } finally {
    const id = await detail.getAttribute('data-skill-id');
    if (id) await page.request.delete(`/api/skills/${id}`);
  }
});
