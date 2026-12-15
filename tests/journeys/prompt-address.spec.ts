// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { adminCredentials, login, test } from '../e2e/fixtures/auth';
import {
  createPrompt,
  openPrompt,
  pane,
  paneTitle,
  promptAction,
  row,
  searchLibrary,
} from '../e2e/helpers/library';

test('a prompt has an address that survives sign-in and Back', async ({
  page,
  browser,
  baseURL,
}) => {
  const title = `Address ${randomUUID()}`;
  const id = await createPrompt(page, title, 'Reachable by its own address.');

  await page.goto('/');
  await openPrompt(page, title);
  await expect(page).toHaveURL(new RegExp(`/prompts/${id}$`));
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);

  const guestContext = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
  });
  try {
    const guest = await guestContext.newPage();
    await guest.goto(`/prompts/${id}`);
    await expect(guest).toHaveURL(/\/auth\/login\?next=/);
    await guest.locator('#username-or-email').fill(adminCredentials.username);
    await guest.locator('#password').fill(adminCredentials.password);
    await guest.locator('#login-form button[type="submit"]').click();
    await guest.waitForURL(`**/prompts/${id}`);
    await expect(paneTitle(guest)).toHaveText(title);
  } finally {
    await guestContext.close();
  }
});

test('the open prompt survives a filter, and Trash with Undo clears and restores it', async ({
  page,
}) => {
  const title = `Recover ${randomUUID()}`;
  const id = await createPrompt(page, title, 'Move me to Trash and back.');

  await page.goto('/');
  await openPrompt(page, title);

  // A search that hides the row leaves the pane alone.
  await searchLibrary(page, 'nothingmatchesthis');
  await expect(row(page, title)).toHaveCount(0);
  await expect(paneTitle(page)).toHaveText(title);
  await searchLibrary(page, title);
  await expect(row(page, title)).toHaveAttribute('aria-current', 'true');
  await expect(page).toHaveURL(new RegExp(`/prompts/${id}$`));

  await promptAction(page, title, '.delete-btn');
  await page
    .getByRole('dialog', { name: 'Move to Trash', exact: true })
    .getByRole('button', { name: /move to trash/i })
    .click();
  await expect(pane(page)).toHaveAttribute('data-pane-state', 'nothing-selected');
  await expect(page).toHaveURL(/\/$/);
  await expect(row(page, title)).toHaveCount(0);

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row(page, title)).toBeVisible();
});

test('a prompt still opens after the access token has expired', async ({
  page,
  browser,
  baseURL,
}) => {
  const title = `Expired ${randomUUID()}`;
  await createPrompt(page, title, 'Still readable after the session renews.');

  // The saved sign-in has no refresh token (it lives in sessionStorage), so sign in here.
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const session = await context.newPage();
    await login(session, adminCredentials);
    await expect(row(session, title)).toBeVisible();

    // The server treats an unreadable token like an expired one.
    const access = (await context.cookies()).find((cookie) => cookie.name === 'access_token');
    expect(access).toBeDefined();
    await context.addCookies([{ ...access!, value: 'expired' }]);

    await openPrompt(session, title);
    await expect(row(session, title)).toBeVisible();
  } finally {
    await context.close();
  }
});

test('closing History or the editor shows changes made elsewhere', async ({ page }) => {
  const title = `Elsewhere ${randomUUID()}`;
  const id = await createPrompt(page, title, 'First wording.');
  const changeElsewhere = async (prompt: string) => {
    const response = await page.request.put(`/api/prompts/${id}`, {
      multipart: { title, prompt },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  };
  const content = pane(page).locator('.pane-content');

  await page.goto('/');
  await openPrompt(page, title);

  await changeElsewhere('Second wording.');
  await promptAction(page, title, '.history-btn');
  // Clicking the row again above does not reload, so the pane is still behind.
  await expect(content).toHaveText('First wording.');
  await page
    .locator('#version-history-modal')
    .getByRole('button', { name: 'Close', exact: true })
    .last()
    .click();
  await expect(content).toHaveText('Second wording.');

  await changeElsewhere('Third wording.');
  await promptAction(page, title, '.edit-btn');
  await page.locator('#cancel-btn-edit-modal').click();
  await expect(content).toHaveText('Third wording.');
});
