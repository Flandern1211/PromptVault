// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createRegularUser, login, test } from '../e2e/fixtures/auth';
import { promptAction } from '../e2e/helpers/library';

test.beforeEach(() => {
  // Restoring replaces the entire database. Never run these mutations against
  // a manually started server or a developer's database.
  expect(process.env.E2E_DISPOSABLE, 'Requires the disposable E2E runner').toBe('1');
  expect(process.env.PROMPTVAULT_DATA_DIR, 'Requires the disposable data directory').toBeTruthy();
});

test('create-user dialog manages keyboard focus', async ({ page }) => {
  await page.goto('/admin/users');
  const trigger = page.locator('#add-user-btn');
  const dialog = page.locator('#create-user-modal');
  const close = dialog.getByRole('button', { name: /close/i });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.locator('#create-user-cancel-btn')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('backs up and restores a prompt and records the restore', async ({ page }) => {
  test.setTimeout(90000);
  const original = 'Backup journey original';
  const changed = 'Backup journey changed';
  await page.goto('/');
  await page.locator('#new-menu-btn').click();
  await page.locator('#new-prompt-btn').click();
  await page.locator('#prompt-title').fill(original);
  await page.locator('#prompt-content').fill('Content preserved in the backup');
  await page.locator('#prompt-form button[type="submit"]').click();
  await expect(page.locator('#prompt-editor')).toBeHidden();
  await expect(page.locator('.prompt-item', { hasText: original })).toBeVisible();

  await page.goto('/backup-management');
  await page.locator('#backup-name').fill('e2e-backup');
  const create = page.waitForResponse(
    (response) => response.url().endsWith('/api/backups') && response.request().method() === 'POST'
  );
  await page.locator('button[onclick="createBackup()"]').click();
  const createResponse = await create;
  expect(createResponse.ok(), await createResponse.text()).toBeTruthy();
  const result = (await createResponse.json()) as { backup_id: string };
  const backup = page.locator('#backup-list [data-id]').filter({ hasText: result.backup_id });
  await expect(backup).toBeVisible();
  await expect(backup).toContainText('e2e_admin');
  await expect(backup).toContainText(/\d+\s+prompt/i);
  const files = await readdir(path.join(process.env.PROMPTVAULT_DATA_DIR!, 'backups'), {
    recursive: true,
  });
  const dataFiles = files.filter((file) => file.includes(result.backup_id));
  const artifact = dataFiles.find((file) => file.endsWith('.db'));
  if (!artifact) throw new Error('Backup database artifact was not created');
  expect(
    (await stat(path.join(process.env.PROMPTVAULT_DATA_DIR!, 'backups', artifact))).size
  ).toBeGreaterThan(0);

  await page.goto('/');
  await promptAction(page, original, '.edit-btn');
  await page.locator('#prompt-title').fill(changed);
  await page.locator('#prompt-form button[type="submit"]').click();
  await expect(page.locator('.prompt-item', { hasText: changed })).toBeVisible();

  await page.goto('/backup-management');
  await page
    .locator('#backup-list [data-id]')
    .filter({ hasText: result.backup_id })
    .getByRole('button', { name: /restore/i })
    .click();
  await expect(page.locator('#restore-modal')).toBeVisible();
  const restore = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/backups/${result.backup_id}/restore`) &&
      response.request().method() === 'POST'
  );
  await page.locator('#confirm-restore-btn').click();
  const restoreResponse = await restore;
  expect(restoreResponse.ok(), await restoreResponse.text()).toBeTruthy();
  await expect(page).toHaveURL(/\/$/, { timeout: 15000 });
  await expect(page.locator('.prompt-item', { hasText: original })).toBeVisible();
  await expect(page.locator('.prompt-item', { hasText: changed })).toHaveCount(0);
  await page.goto('/backup-management');
  const audit = page.locator('#audit-log-table');
  await expect(audit).toBeHidden();
  await page.locator('summary').filter({ hasText: 'Backup Statistics' }).click();
  await expect(audit).toBeVisible();
  await expect(audit).toContainText(/restore/i);
});

test('creates a user, changes their role, and blocks login after deactivation', async ({
  page,
  browser,
}) => {
  const username = 'e2e_managed_user';
  const password = 'Managed-User-Password123!';
  await page.goto('/admin/users');
  await page.locator('#add-user-btn').click();
  await page.locator('#create-username').fill(username);
  await page.locator('#create-email').fill('e2e-managed@example.invalid');
  await page.locator('#create-password').fill(password);
  await page.locator('#create-confirm-password').fill(password);
  await page.locator('#create-user-submit-btn').click();
  await expect(page.locator('#create-user-modal')).toBeHidden();
  const row = page.locator('#users-table-body tr', { hasText: username });
  await expect(row).toBeVisible();
  await row.locator('[data-action="edit-user"]').click();
  await page.locator('#edit-role').selectOption('editor');
  await page.locator('#save-user-btn').click();
  await expect(page.locator('#edit-user-modal')).toBeHidden();
  await page.reload();
  await expect(row).toContainText(/editor/i);
  await row.locator('[data-action="edit-user"]').click();
  await expect(page.locator('#edit-user-modal')).toBeVisible();
  await expect(page.locator('#edit-is-active')).toBeChecked();
  await page.locator('#edit-is-active').uncheck();
  await page.locator('#save-user-btn').click();
  await expect(page.locator('#edit-user-modal')).toBeHidden();
  await expect(row).toContainText(/inactive/i);

  const guest = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    storageState: { cookies: [], origins: [] },
  });
  try {
    const login = await guest.newPage();
    await login.goto('/auth/login');
    await login.locator('#username-or-email').fill(username);
    await login.locator('#password').fill(password);
    const response = login.waitForResponse(
      (response) =>
        response.url().endsWith('/api/auth/login') && response.request().method() === 'POST'
    );
    await login.locator('#login-form button[type="submit"]').click();
    expect((await response).status()).toBe(401);
    await expect(login).toHaveURL(/\/auth\/login/);
    await expect(login.locator('#login-form')).toBeVisible();
    await expect(login.locator('#login-error-summary')).toBeVisible();
  } finally {
    await guest.close();
  }
});

test('shows user roles, status and actions at 390px before the statistics', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/users');
  await page.locator('#search-input').fill('e2e_admin');
  const row = page.locator('#users-table-body tr', { hasText: 'e2e_admin' });
  await expect(row.getByText('Admin', { exact: true })).toBeVisible();
  await expect(row.getByText('Active', { exact: true })).toBeVisible();
  await expect(row).toBeInViewport();
  const stats = await page.locator('#total-users').boundingBox();
  const rowBox = await row.boundingBox();
  expect(stats!.y).toBeGreaterThan(rowBox!.y + rowBox!.height);
  for (const action of await row.getByRole('button').all()) {
    await expect(action).toBeInViewport({ ratio: 1 });
  }
  await expect(row.locator('[data-action="delete-user"]')).toBeVisible();
  await page.locator('#mobile-menu-toggle').click();
  await page.locator('#mobile-sidebar').getByRole('button', { name: 'Français' }).click();
  const menu = page.locator('#mobile-menu-toggle');
  if ((await menu.getAttribute('aria-expanded')) === 'true') await page.keyboard.press('Escape');
  await expect(row.getByText('Actif', { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: /modifier.*e2e_admin/i })).toBeVisible();
  await row.locator('[data-action="edit-user"]').click();
  await expect(page.locator('#edit-user-modal')).toBeVisible();
});

test('opens backup settings with the keyboard at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/backup-management');
  await expect(page.locator('#backup-create-form')).toBeVisible();
  await expect(page.locator('#backup-list')).toBeVisible();
  await expect(page.locator('main details[open]')).toHaveCount(0);

  const schedule = page.locator('summary').filter({ hasText: 'Scheduled Backups' });
  await schedule.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#schedule-form')).toBeVisible();
  expect(await page.locator('main').evaluate((main) => main.scrollWidth)).toBeLessThanOrEqual(390);
  await page.keyboard.press('Space');
  await expect(page.locator('#schedule-form')).toBeHidden();
});

test('shows endpoint traffic to administrators only', async ({ page, browser }) => {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.goto('/admin/users');
  await page
    .getByRole('navigation', { name: 'Admin sections' })
    .getByRole('link', { name: 'Observability' })
    .click();
  await expect(page.getByRole('heading', { name: 'Observability' })).toBeVisible();

  const tagRequests = page
    .getByRole('row', { name: /GET \/api\/tags / })
    .getByRole('cell')
    .first();
  const baseline = (await tagRequests.count()) ? Number(await tagRequests.textContent()) : 0;
  expect((await page.request.get('/api/tags')).ok()).toBeTruthy();
  await expect
    .poll(
      async () => {
        await page.reload();
        return (await tagRequests.count()) ? Number(await tagRequests.textContent()) : 0;
      },
      { timeout: 15000 }
    )
    .toBeGreaterThan(baseline);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator('main').evaluate((main) => main.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.getByRole('columnheader', { name: 'Estimated p95 (ms)' })).toBeAttached();
  expect(await page.evaluate(async () => !!(await caches.match('/admin/observability')))).toBe(
    false
  );

  await page.goto('/admin/%6fbservability');
  await expect(page.getByRole('heading', { name: 'Observability' })).toBeVisible();
  expect(await page.evaluate(async () => !!(await caches.match(location.href)))).toBe(false);

  await page.locator('#mobile-menu-toggle').click();
  await page.locator('#mobile-sidebar').getByRole('button', { name: 'Français' }).click();
  await expect(page.getByRole('heading', { name: 'Observabilité' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'p95 estimé (ms)' })).toBeAttached();

  const user = await createRegularUser(page);
  const guest = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    storageState: { cookies: [], origins: [] },
  });
  try {
    const regular = await guest.newPage();
    await login(regular, user);
    await expect(regular.getByRole('link', { name: 'Observability' })).toHaveCount(0);
    const denied = await regular.goto('/admin/observability');
    expect(denied?.status()).toBe(403);
    await expect(regular.getByRole('table')).toHaveCount(0);
  } finally {
    await guest.close();
  }
});
