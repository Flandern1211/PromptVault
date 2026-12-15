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
import { buildZip } from '../e2e/helpers/zip';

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

  const response = await page.request.get(`/api/prompts/${id}/versions`);
  expect(response.ok()).toBeTruthy();
  const { items } = await response.json();
  const address = `/prompts/${id}?tab=history&version=${items[0].version_id}`;

  const guestContext = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
  });
  try {
    const guest = await guestContext.newPage();
    await guest.goto(address);
    await expect(guest).toHaveURL(/\/auth\/login\?next=/);
    await guest.locator('#username-or-email').fill(adminCredentials.username);
    await guest.locator('#password').fill(adminCredentials.password);
    await guest.locator('#login-form button[type="submit"]').click();
    await guest.waitForURL(new URL(address, baseURL).href);
    await expect(paneTitle(guest)).toHaveText(title);
    await expect(pane(guest).getByRole('heading', { name: 'Changes in version 1' })).toBeVisible();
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
  await expect(row(page, title).locator('.row-link')).toHaveAttribute('aria-current', 'true');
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
  await pane(page).getByRole('button', { name: 'History', exact: true }).click();
  await expect(pane(page).getByRole('heading', { name: 'Changes in version 2' })).toBeVisible();
  await pane(page).getByRole('button', { name: 'Prompt', exact: true }).click();
  await expect(content).toHaveText('Second wording.');

  await changeElsewhere('Third wording.');
  await promptAction(page, title, '.edit-btn');
  await page.locator('#cancel-btn-edit-modal').click();
  await expect(content).toHaveText('Third wording.');
});

test('Back cancels Trash before navigating between prompts', async ({ page }) => {
  const token = randomUUID();
  const first = `First ${token}`;
  const second = `Second ${token}`;
  await createPrompt(page, first, 'First prompt.');
  const id = await createPrompt(page, second, 'Second prompt.');

  await page.goto('/');
  await openPrompt(page, first);
  await promptAction(page, second, '.delete-btn');
  const dialog = page.getByRole('dialog', { name: 'Move to Trash', exact: true });
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(paneTitle(page)).toHaveText(second);
  await expect(page).toHaveURL(new RegExp(`/prompts/${id}$`));
  expect((await page.request.get(`/api/prompts/${id}`)).ok()).toBe(true);
  await page.goBack();
  await expect(paneTitle(page)).toHaveText(first);
});

test('the prompt load error updates when the language changes', async ({ page }) => {
  const title = `Load error ${randomUUID()}`;
  const id = await createPrompt(page, title, 'Temporarily unavailable.');
  await page.route(`**/api/prompts/${id}`, (route) => route.fulfill({ status: 500 }));
  await page.goto(`/prompts/${id}`);
  await expect(pane(page)).toHaveAttribute('data-pane-state', 'load-error');
  await expect(paneTitle(page)).toHaveText("This prompt couldn't be loaded.");

  await page.locator('#account-menu-btn').click();
  await page.locator('#account-menu [data-lang="fr"]').click();
  await expect(paneTitle(page)).toHaveText('Impossible de charger ce prompt.');
  await expect(pane(page)).toContainText('Erreur inconnue');
  await expect(pane(page).getByRole('button', { name: 'Réessayer', exact: true })).toBeVisible();
});

test('an open skill survives cancelling New prompt and backing out of Move to Trash', async ({
  page,
}) => {
  const title = `skill-${randomUUID()}`;
  const response = await page.request.post('/api/skills/import', {
    multipart: {
      archive: {
        name: `${title}.zip`,
        mimeType: 'application/zip',
        buffer: buildZip({
          [`${title}/SKILL.md`]: `---\nname: ${title}\ndescription: Test skill.\n---\n# Test\n`,
        }),
      },
    },
  });
  expect(response.ok()).toBe(true);
  await createPrompt(page, `Prompt ${title}`, 'A neighboring row.');
  await page.goto('/');
  await searchLibrary(page, title);
  const links = page.locator('#prompts-list .row-link');
  await expect(links).toHaveCount(2);
  const skill = row(page, title).and(page.locator('[data-item-type="skill"]')).locator('.row-link');
  if (
    (await links
      .first()
      .evaluate((link) => link.closest('.prompt-item')?.getAttribute('data-item-type'))) === 'skill'
  ) {
    await links.last().focus();
    await page.keyboard.press('ArrowUp');
  } else {
    await links.first().focus();
    await page.keyboard.press('ArrowDown');
  }
  await expect(pane(page)).toHaveAttribute('data-pane-state', 'skill');
  const skillId = ((await response.json()) as { skill: { id: number } }).skill.id;
  await expect(page).toHaveURL(new RegExp(`/prompts/${skillId}$`));

  await page.locator('#new-menu-btn').click();
  await page.locator('#new-prompt-btn').click();
  await expect(page.locator('#prompt-editor')).toBeVisible();
  await page.locator('#cancel-btn-edit-modal').click();
  await expect.poll(() => page.evaluate(() => history.state?.modal ?? null)).toBeNull();
  await expect(paneTitle(page)).toHaveText(title);

  await pane(page).locator('.pane-menu-btn').click();
  await pane(page).locator('.delete-btn').click();
  const confirm = page.getByRole('dialog', { name: 'Move to Trash', exact: true });
  await expect(confirm).toBeVisible();
  await page.goBack();
  await expect(confirm).toBeHidden();
  await expect(pane(page)).toHaveAttribute('data-pane-state', 'skill');
  await expect(paneTitle(page)).toHaveText(title);
  await expect(page).toHaveURL(new RegExp(`/prompts/${skillId}$`));
  await expect(skill).toBeVisible();
  await page.request.delete(`/api/skills/${skillId}`);
});

test('loads older snapshots in pages of 20 and reopens their exact address', async ({ page }) => {
  const title = `Long history ${randomUUID()}`;
  const id = await createPrompt(page, title, 'Initial wording.');
  for (let version = 2; version <= 22; version += 1) {
    const response = await page.request.put(`/api/prompts/${id}`, {
      multipart: {
        title,
        prompt: `Wording from version ${version}.`,
        commit_message: `Edit ${version}`,
      },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  }

  await page.goto(`/prompts/${id}?tab=history`);
  const timeline = pane(page).getByRole('region', { name: 'Version history', exact: true });
  const entries = timeline.locator('[data-version-id]');
  await expect(entries).toHaveCount(20);
  await expect(entries.first()).toContainText('Version 22');
  await expect(entries.first().locator('time')).toBeVisible();
  const newestId = await entries.first().getAttribute('data-version-id');
  expect(newestId).toBeTruthy();
  await expect(entries.first()).not.toContainText(newestId!.slice(0, 8));

  await timeline.getByRole('button', { name: 'Load older versions' }).click();
  await expect(entries).toHaveCount(22);
  await expect(timeline.getByRole('button', { name: 'Load older versions' })).toBeHidden();
  const versionTwo = timeline.getByRole('button', { name: /^Version 2(?!\d)/ });
  await versionTwo.click();
  await expect(versionTwo).toHaveAttribute('aria-pressed', 'true');
  const address = page.url();
  expect(new URL(address).searchParams.get('version')).toBe(
    await versionTwo.getAttribute('data-version-id')
  );

  await page.goBack();
  await expect(entries.first()).toHaveAttribute('aria-pressed', 'true');
  await page.goForward();
  await expect(versionTwo).toHaveAttribute('aria-pressed', 'true');
  await page.goto(address);
  await expect(versionTwo).toHaveAttribute('aria-pressed', 'true');
  await expect(pane(page).getByRole('heading', { name: 'Changes in version 2' })).toBeVisible();
});
