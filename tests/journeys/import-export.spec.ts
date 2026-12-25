// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { test } from '../e2e/fixtures/auth';
import { buildZip } from '../e2e/helpers/zip';

type PromptData = {
  title: string;
  prompt: string;
  category: string;
  tags?: string[];
  favorite?: boolean;
  note?: string;
  semantic_version?: string | null;
};

type PromptVaultExport = {
  prompts: Record<string, { data: PromptData }>;
};

function uniqueName(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

function assertDisposableBeforeReplace(): void {
  if (process.env.E2E_DISPOSABLE !== '1') {
    throw new Error(
      'Replace import journey requires E2E_DISPOSABLE=1; refusing to mutate a non-disposable database.'
    );
  }
}

async function createPrompt(
  page: import('@playwright/test').Page,
  prompt: { title: string; body: string; category: string; tag: string }
): Promise<void> {
  await page.goto('/');
  await page.locator('#new-menu-btn').click();
  await page.locator('#new-prompt-btn').click();
  await page.locator('#prompt-title').fill(prompt.title);
  await page.locator('#prompt-content').fill(prompt.body);
  await page.locator('#prompt-category').selectOption(prompt.category);
  const tagInput = page.locator('#prompt-tags-input');
  await tagInput.fill(prompt.tag.slice(0, 40));
  await tagInput.press('Enter');
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes('/api/prompts') && response.request().method() === 'POST'
    ),
    page.locator('#prompt-form button[type="submit"]').click(),
  ]);
  await expect(page.locator('#prompt-editor')).toBeHidden();
}

async function createCategory(page: import('@playwright/test').Page, name: string): Promise<void> {
  await page.goto('/manage-categories');
  await page.locator('#category-create-name').fill(name);
  await page.locator('#category-create-form button[type="submit"]').click();
  await expect(
    page.locator('tbody tr', {
      has: page.locator(`input[data-field="name"][value="${name}"]`),
    })
  ).toHaveCount(1);
}

async function activePromptData(page: import('@playwright/test').Page): Promise<PromptData[]> {
  const response = await page.request.get('/api/prompts');
  expect(response.ok()).toBeTruthy();
  const payload = (await response.json()) as { prompts: Record<string, PromptData> };
  return Object.values(payload.prompts).map((data) => ({
    title: data.title,
    prompt: data.prompt,
    category: data.category,
    tags: [...(data.tags ?? [])].sort(),
    favorite: data.favorite ?? false,
    note: data.note ?? '',
    semantic_version: data.semantic_version ?? null,
  }));
}

async function setImportFile(
  page: import('@playwright/test').Page,
  filename: string,
  buffer: Buffer
): Promise<void> {
  await page.locator('#import-file').setInputFiles({
    name: filename,
    mimeType: 'application/json',
    buffer,
  });
  await page.locator('button[name="preview_import"]').click();
  await expect(page.locator('#preview-panel')).toBeVisible();
}

test('exports prompt contents and replaces from the downloaded JSON through the UI', async ({
  page,
}) => {
  const original = {
    title: uniqueName('round-trip'),
    body: `Actual exported body ${randomUUID()}`,
    category: uniqueName('round-trip-category'),
    tag: uniqueName('tag'),
  };
  await createCategory(page, original.category);
  await createPrompt(page, original);
  const before = (await activePromptData(page)).sort((a, b) => a.title.localeCompare(b.title));

  await page.goto('/import-export');
  await page.locator('#export-format').selectOption('json');
  await page.locator('#export-filename').fill(uniqueName('journey-export'));
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('button[name="export_action"]').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  const downloadPath = await download.path();
  if (!downloadPath) throw new Error('The export did not produce a file');
  const downloadedBytes = readFileSync(downloadPath);
  const exported = JSON.parse(downloadedBytes.toString('utf8')) as PromptVaultExport;
  const exportedPrompt = Object.values(exported.prompts)
    .map((entry) => entry.data)
    .find((data) => data.title === original.title);
  expect(exportedPrompt).toMatchObject({
    title: original.title,
    prompt: original.body,
    category: original.category,
    tags: [original.tag],
  });

  assertDisposableBeforeReplace();
  await setImportFile(page, download.suggestedFilename(), downloadedBytes);
  await page.locator('#import-mode').selectOption('replace');
  const [importResponse] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === '/api/import'),
    page.locator('#confirm-btn').click(),
  ]);
  expect(importResponse.ok()).toBeTruthy();
  const after = (await activePromptData(page)).sort((a, b) => a.title.localeCompare(b.title));
  // Uncategorized prompts stay uncategorized across the round trip; "No
  // category" is only the UI's display label for an empty category.
  expect(after).toEqual(before);

  await page.goto('/');
  await expect(page.locator('.prompt-item').filter({ hasText: original.title })).toBeVisible();
});

test('failed replacement rolls back its first staged row and preserves originals', async ({
  page,
}) => {
  const firstOriginal = {
    title: uniqueName('preserve-original'),
    body: `Original content ${randomUUID()}`,
    category: uniqueName('original-category'),
    tag: uniqueName('original-tag'),
  };
  const secondOriginal = {
    title: uniqueName('preserve-original'),
    body: `Another original content ${randomUUID()}`,
    category: uniqueName('original-category'),
    tag: uniqueName('original-tag'),
  };
  await createCategory(page, firstOriginal.category);
  await createCategory(page, secondOriginal.category);
  await createPrompt(page, firstOriginal);
  await createPrompt(page, secondOriginal);
  const before = (await activePromptData(page)).sort((a, b) => a.title.localeCompare(b.title));

  const candidateTitle = uniqueName('replacement-first-row');
  const malformedTitle = uniqueName('replacement-failing-row');
  const failingPayload = Buffer.from(
    JSON.stringify([
      {
        title: candidateTitle,
        prompt: 'This row stages successfully before the next row fails.',
        category: uniqueName('replacement-category'),
        tags: [],
        favorite: false,
      },
      {
        title: malformedTitle,
        prompt: 'A dictionary cannot be persisted in the Boolean favorite column.',
        category: uniqueName('replacement-category'),
        tags: [],
        favorite: { invalid: 'boolean value' },
      },
    ])
  );

  assertDisposableBeforeReplace();
  await page.goto('/import-export');
  await setImportFile(page, 'replacement-rollback.json', failingPayload);
  await page.locator('#import-mode').selectOption('replace');
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => new URL(candidate.url()).pathname === '/api/import'),
    page.locator('#confirm-btn').click(),
  ]);
  expect(response.status()).toBe(500);
  expect(await response.json()).toEqual({ error: 'Import failed: Unable to replace prompts.' });

  const after = (await activePromptData(page)).sort((a, b) => a.title.localeCompare(b.title));
  expect(after).toEqual(before);
  expect(after.map((prompt) => prompt.title)).not.toContain(candidateTitle);
  expect(after.map((prompt) => prompt.title)).not.toContain(malformedTitle);
});

test('imports and browses a skill through the desktop UI', async ({ page }) => {
  const name = uniqueName('journey-skill');
  const archive = buildZip({
    [`${name}/SKILL.md`]: `---\nname: ${name}\ndescription: Import export journey skill.\n---\n# ${name}\nInstructions for the journey.\n`,
    [`${name}/references/guide.md`]: '# Guide\nA downloadable skill reference.\n',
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
  await expect(detail.locator('.skill-title')).toContainText(name);
  const skillId = await detail.getAttribute('data-skill-id');
  expect(skillId).toBeTruthy();
  try {
    await page.goto('/skills');
    const skillCard = page.locator('.skill-item').filter({ hasText: name });
    await expect(skillCard).toBeVisible();
    await skillCard.click();
    const browsedDetail = page.locator('.skill-detail-overlay');
    await expect(browsedDetail.locator('.skill-title')).toContainText(name);
    // The skill detail now also renders a desktop-only version history tree;
    // scope to the live file tree so the selector matches exactly one item.
    const fileTree = browsedDetail.locator('.skill-files-section [role="tree"]');
    const currentFiles = browsedDetail.locator('.skill-files-section');
    await fileTree.locator('[role="treeitem"][data-path="references"]').click();
    await fileTree.locator('[role="treeitem"][data-path="references/guide.md"]').click();
    await expect(currentFiles.locator('.viewer-name')).toHaveText('references/guide.md');
    await expect(currentFiles.locator('.viewer-text')).toContainText(
      'A downloadable skill reference.'
    );
  } finally {
    await page.request.delete(`/api/skills/${skillId}`);
  }
});

test('guests receive 401 from prompt export and import endpoints', async ({ page, browser }) => {
  await page.goto('/');
  const guestContext = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    storageState: { cookies: [], origins: [] },
  });
  try {
    expect((await guestContext.request.get('/api/auth/me')).status()).toBe(401);
    const exportResponse = await guestContext.request.post('/api/export', {
      multipart: {
        format: 'json',
        filename: 'guest-export',
        include_favorites: 'false',
        include_metadata: 'true',
      },
    });
    expect(exportResponse.status()).toBe(401);

    const importResponse = await guestContext.request.post('/api/import', {
      multipart: {
        file: {
          name: 'guest-import.json',
          mimeType: 'application/json',
          buffer: Buffer.from('[]'),
        },
        mode: 'append',
        validate_data: 'true',
      },
    });
    expect(importResponse.status()).toBe(401);
  } finally {
    await guestContext.close();
  }
});
