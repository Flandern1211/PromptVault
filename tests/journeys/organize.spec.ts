// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { test } from '../e2e/fixtures/auth';

async function create(page: Page, kind: 'categories' | 'tags', name: string) {
  const response = await page.request.post(`/api/${kind}`, { data: { name } });
  expect(response.status()).toBeLessThan(300);
}

const section = (page: Page, kind: 'categories' | 'tags') => page.locator(`#organize-${kind}`);
const row = (page: Page, kind: 'categories' | 'tags', name: string) =>
  section(page, kind).locator('li', { hasText: name });

test('merges two tags with a selection and one action, then undoes it', async ({ page }) => {
  const id = randomUUID().slice(0, 8);
  const keep = `keep-${id}`;
  const drop = `drop-${id}`;
  await create(page, 'tags', keep);
  await create(page, 'tags', drop);

  await page.goto('/organize');
  await row(page, 'tags', drop).getByRole('checkbox').check();
  await section(page, 'tags').getByRole('button', { name: 'Merge into…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel('Merge into (the one that remains)')
    .selectOption({ label: `${keep} (0)` });
  await dialog.getByRole('button', { name: 'Merge', exact: true }).click();

  await expect(row(page, 'tags', drop)).toHaveCount(0);
  await expect(row(page, 'tags', keep)).toBeVisible();

  await section(page, 'tags').getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'tags', drop)).toBeVisible();
});

test('renames and recolours a category and the count matches the sidebar and Import/Export', async ({
  page,
}) => {
  const id = randomUUID().slice(0, 8);
  const name = `cat-${id}`;
  const renamed = `renamed-${id}`;
  await create(page, 'categories', name);

  await page.goto('/organize');
  await row(page, 'categories', name)
    .getByRole('button', { name: `Rename ${name}` })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(`New name for ${name}`).fill(renamed);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row(page, 'categories', renamed)).toBeVisible();

  await row(page, 'categories', renamed)
    .getByLabel(`Colour of ${renamed}`)
    .evaluate((input: HTMLInputElement) => {
      input.value = '#22c55e';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  await expect
    .poll(async () => {
      const data = await (await page.request.get('/api/categories/manage')).json();
      return data.items
        .find((item: { name: string }) => item.name === renamed)
        ?.color?.toUpperCase();
    })
    .toBe('#22C55E');

  const total = Number(await page.locator('#organize-categories-count').innerText());
  await page.goto('/');
  // The sidebar lists "All Categories" plus one entry per category.
  await expect(page.locator('#categories-list li')).toHaveCount(total + 1);
  await page.goto('/import-export');
  await expect(page.locator('#total-categories')).toHaveText(String(total));
});

test('edits tags from the sidebar dialog', async ({ page }) => {
  const id = randomUUID().slice(0, 8);
  const name = `side-${id}`;
  const renamed = `side-renamed-${id}`;
  await create(page, 'tags', name);

  await page.goto('/');
  await page.locator('[data-organize-kind="tag"]').click();
  const list = page.getByRole('dialog');
  await list
    .locator('li', { hasText: name })
    .getByRole('button', { name: `Rename ${name}` })
    .click();
  const rename = page.getByRole('dialog').last();
  await rename.getByLabel(`New name for ${name}`).fill(renamed);
  await rename.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(list.locator('li', { hasText: renamed })).toBeVisible();

  // Closing after a change reloads the page so the sidebar shows the new name.
  await list.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(page.locator(`#tags-list [data-tag="${renamed}"]`)).toBeVisible();
});

test('the old manage pages redirect to their Organize sections and focus the heading', async ({
  page,
}) => {
  for (const [old, kind] of [
    ['/manage-categories', 'categories'],
    ['/manage-tags', 'tags'],
  ] as const) {
    await page.goto(old);
    await expect(page).toHaveURL(new RegExp(`/organize#${kind}$`));
    await expect(page.locator(`#organize-${kind}-title`)).toBeFocused();
  }
});

test('saves a description from the row details and keeps it after a reload', async ({ page }) => {
  const name = `desc-${randomUUID().slice(0, 8)}`;
  await create(page, 'categories', name);

  await page.goto('/organize');
  await row(page, 'categories', name)
    .getByRole('button', { name: `Details of ${name}`, exact: true })
    .click();
  const field = page.getByLabel(`Description of ${name}`);
  await field.fill('Used for release notes');
  await field.locator('xpath=ancestor::form').getByRole('button', { name: 'Save' }).click();

  await page.reload();
  await row(page, 'categories', name)
    .getByRole('button', { name: `Details of ${name}`, exact: true })
    .click();
  await expect(page.getByLabel(`Description of ${name}`)).toHaveValue('Used for release notes');
});

test('lists an unused tag in Health and exports it from Tools', async ({ page }) => {
  const name = `unused-${randomUUID().slice(0, 8)}`;
  await create(page, 'tags', name);

  await page.goto('/organize');
  await page.locator('#organize-health > summary').click();
  await expect(page.locator('#organize-health-tags')).toContainText(name);

  await page.locator('#organize-tools > summary').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#organize-tools-tags').getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('tags.json');
});

test('imports a category from a JSON file through Tools', async ({ page }) => {
  const name = `imported-${randomUUID().slice(0, 8)}`;
  await page.goto('/organize');
  await page.locator('#organize-tools > summary').click();
  await page
    .locator('#organize-tools-categories')
    .getByLabel('JSON file to import')
    .setInputFiles({
      name: 'categories.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ items: [{ name }] })),
    });
  await page
    .locator('#organize-tools-categories')
    .getByRole('button', { name: 'Import', exact: true })
    .click();
  await expect(row(page, 'categories', name)).toBeVisible();
});

test('assigns a category to a prompt that has none from Health', async ({ page }) => {
  const id = randomUUID().slice(0, 8);
  const category = `assign-${id}`;
  const title = `Uncategorised ${id}`;
  await create(page, 'categories', category);
  const created = await page.request.post('/api/prompts', {
    form: { title, prompt: 'Body text' },
  });
  expect(created.status()).toBe(201);
  const { prompt_id: promptId } = (await created.json()) as { prompt_id: number };

  await page.goto('/organize');
  await page.locator('#organize-health > summary').click();
  const item = page.locator('#organize-health-categories li', { hasText: title });
  await item.getByLabel(`Category for ${title}`).selectOption(category);
  await item.getByRole('button', { name: 'Assign' }).click();
  await expect(item).toHaveCount(0);

  const prompt = await (await page.request.get(`/api/prompts/${promptId}`)).json();
  expect(prompt.category).toBe(category);
});
