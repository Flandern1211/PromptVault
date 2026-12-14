// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { test } from '../e2e/fixtures/auth';

test('downloads a backup from its row and records the download', async ({
  authenticatedPage: page,
}) => {
  const created = await page.request.post('/api/backups', { form: { name: 'browser-download' } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const { backup_id } = (await created.json()) as { backup_id: string };

  await page.goto('/backup-management');
  const row = page.locator('#backup-list').locator('[data-id]').filter({ hasText: backup_id });
  await expect(row.getByRole('link', { name: 'Download' })).toBeVisible();
  await page.locator('#account-menu-btn').click();
  await page.locator('#account-menu').getByRole('button', { name: 'Français' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    row.getByRole('link', { name: 'Télécharger' }).click(),
  ]);

  const metadataResponse = await page.request.get(`/api/backups/${backup_id}`);
  expect(metadataResponse.ok()).toBeTruthy();
  const metadata = (await metadataResponse.json()) as { filename: string; storage_path: string };
  expect(download.suggestedFilename()).toBe(metadata.filename);
  expect(await download.failure()).toBeNull();
  expect(await readFile(await download.path())).toEqual(await readFile(metadata.storage_path));

  const audit = await page.request.get('/api/backup-audit-log?operation=backup.download');
  expect(audit.ok()).toBeTruthy();
  expect(await audit.json()).toMatchObject({
    entries: expect.arrayContaining([expect.objectContaining({ backup_id, outcome: 'success' })]),
  });
});
