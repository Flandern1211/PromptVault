// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect, type Browser, type Page } from '@playwright/test';
import { adminCredentials, adminStatePath, createRegularUser, login, test } from './fixtures/auth';
import {
  createPrompt,
  deletePrompts,
  horizontalScroll,
  openPrompt,
  pane,
  paneTitle,
  row,
  searchLibrary,
} from './helpers/library';
import { buildZip } from './helpers/zip';

/**
 * Library as a list with a reading pane, and a URL per prompt (spec 014).
 *
 * Needs a signed-in admin; `auth-setup` provides it.
 */

const { username: ADMIN, password: ADMIN_PASSWORD } = adminCredentials;

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

test.use({ viewport: DESKTOP, isMobile: false, hasTouch: false });
test.describe.configure({ mode: 'serial' });

const STAMP = Date.now().toString(36);
const TOKEN = `zzpane${STAMP}`;
const A = `${TOKEN} alpha`;
const B = `${TOKEN} bravo`;
const C = `${TOKEN} charlie`;
const LONG = `${TOKEN} unbroken`;
const SKILL = `e2e-pane-${STAMP}`;
const BODY = 'Write for [AUDIENCE] in a {TONE} voice.';

const ids: Record<string, number> = {};
let skillId = 0;

async function seed(page: Page): Promise<void> {
  if (ids[A]) return;
  for (const [title, body] of [
    [A, BODY],
    [B, 'Second body.'],
    [C, 'Third body.'],
    [LONG, `${'x'.repeat(300)} end`],
  ] as const) {
    ids[title] = await createPrompt(page, title, body, { tags: TOKEN });
  }
  const response = await page.request.post('/api/skills/import', {
    multipart: {
      archive: {
        name: `${SKILL}.zip`,
        mimeType: 'application/zip',
        buffer: buildZip({
          [`${SKILL}/SKILL.md`]: `---\nname: ${SKILL}\ndescription: ${TOKEN} skill.\n---\n# ${TOKEN}\n`,
        }),
      },
    },
  });
  expect(response.ok()).toBe(true);
  skillId = ((await response.json()) as { skill: { id: number } }).skill.id;
}

async function openLibrary(page: Page, path = '/'): Promise<void> {
  await page.goto(path, { waitUntil: 'networkidle' });
}

/** The library narrowed to the rows this run created. */
async function openSeeded(page: Page): Promise<void> {
  await openLibrary(page);
  await searchLibrary(page, TOKEN);
  await expect(row(page, A)).toBeVisible();
}

async function signInOnForm(page: Page, username: string, password: string): Promise<void> {
  await page.locator('#username-or-email').fill(username);
  await page.locator('#password').fill(password);
  await page.locator('#login-form button[type="submit"]').click();
}

/** A page of its own: signed out, unless a stored session is given. */
async function freshPage(
  browser: Browser,
  storageState: string | { cookies: []; origins: [] } = { cookies: [], origins: [] }
): Promise<Page> {
  const context = await browser.newContext({ viewport: DESKTOP, storageState });
  return context.newPage();
}

const path = (page: Page): string => new URL(page.url()).pathname;
const focused = (page: Page): Promise<string> =>
  page.evaluate(() => document.activeElement?.closest('.prompt-item')?.textContent ?? '');

test.beforeEach(async ({ page }) => {
  await seed(page);
});

test.afterAll(async ({ browser }) => {
  const page = await freshPage(browser, adminStatePath);
  await deletePrompts(page, Object.values(ids));
  if (skillId) await page.request.delete(`/api/skills/${skillId}`);
  await page.context().close();
});

test.describe('US2: addresses and history', () => {
  test('Back and Forward follow the selection, and a reload keeps it', async ({ page }) => {
    await openSeeded(page);
    for (const title of [A, B, C]) await openPrompt(page, title);
    expect(path(page)).toBe(`/prompts/${ids[C]}`);

    await page.goBack();
    await expect(paneTitle(page)).toHaveText(B);
    await page.goBack();
    await expect(paneTitle(page)).toHaveText(A);
    await page.goForward();
    await expect(paneTitle(page)).toHaveText(B);

    await page.goForward();
    await page.reload({ waitUntil: 'networkidle' });
    await expect(paneTitle(page)).toHaveText(C);
    await expect(pane(page).locator('.pane-facts')).toContainText(/Owner/);
  });

  test('a deep link outside the first page shows the prompt, unhighlighted', async ({ page }) => {
    // Enough prompts that a third page exists.
    const filler: number[] = [];
    const count = async (): Promise<number> =>
      (
        (await (await page.request.get('/api/prompts?page=1&limit=25')).json()) as {
          total_count: number;
        }
      ).total_count;
    for (let missing = 55 - (await count()); missing > 0; missing--) {
      filler.push(await createPrompt(page, `${TOKEN} filler ${missing}`, 'Filler.'));
    }
    try {
      const third = (await (await page.request.get('/api/prompts?page=3&limit=25')).json()) as {
        prompts: Record<string, { title: string; item_type: string }>;
      };
      const [id, item] = Object.entries(third.prompts).find(
        ([, value]) => value.item_type !== 'skill'
      )!;

      await openLibrary(page, `/prompts/${id}`);
      await expect(paneTitle(page)).toHaveText(item.title);
      await expect(page.locator('#prompts-list [aria-current="true"]')).toHaveCount(0);

      const current = page.locator(`#prompts-list .prompt-item[data-id="${id}"] .row-link`);
      for (let pages = 0; pages < 2; pages++) {
        await page.locator('#load-more-btn').click();
        await page.waitForLoadState('networkidle');
      }
      await expect(current).toHaveAttribute('aria-current', 'true');
      await expect(paneTitle(page)).toHaveText(item.title);
    } finally {
      await deletePrompts(page, filler);
    }
  });

  test('a favorites address opens the same view and prompt in a new tab', async ({ page }) => {
    await page.request.put(`/api/prompts/${ids[A]}/favorite`);
    const other = await page.context().newPage();
    await openLibrary(other, `/favorites/prompts/${ids[A]}`);
    await expect(other.locator('main#main-content')).toHaveAttribute(
      'data-library-view',
      'favorites'
    );
    await expect(paneTitle(other)).toHaveText(A);
    await page.request.put(`/api/prompts/${ids[A]}/favorite`);
  });

  test('unknown, malformed, trashed and forbidden ids look the same', async ({ page, browser }) => {
    const trashed = await createPrompt(page, `${TOKEN} trashed`, 'Gone.');
    await deletePrompts(page, [trashed]);

    const texts: string[] = [];
    for (const ref of ['999999999', 'abc', String(trashed)]) {
      await openLibrary(page, `/prompts/${ref}`);
      await expect(pane(page)).toHaveAttribute('data-pane-state', 'not-found');
      texts.push(await pane(page).innerText());
    }

    const reader = await createRegularUser(page);
    const other = await freshPage(browser);
    await login(other, reader);
    await other.waitForLoadState('networkidle');
    await openLibrary(other, `/prompts/${ids[B]}`);
    await expect(pane(other)).toHaveAttribute('data-pane-state', 'not-found');
    texts.push(await pane(other).innerText());
    await other.context().close();

    expect(new Set(texts).size).toBe(1);
  });

  test('signing in returns to the requested prompt', async ({ browser }) => {
    const page = await freshPage(browser);
    await page.goto(`/prompts/${ids[B]}`);
    await expect(page).toHaveURL(/\/auth\/login\?next=/);
    await signInOnForm(page, ADMIN, ADMIN_PASSWORD);
    await page.waitForURL(`**/prompts/${ids[B]}`);
    await expect(paneTitle(page)).toHaveText(B);
    await page.context().close();
  });

  test('signing in with a second factor returns to the requested prompt', async ({ browser }) => {
    const page = await freshPage(browser);
    // Stand in for an account with 2FA: the challenge step ends in a real session.
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({ json: { challenge_token: 'e2e-challenge', expires_in: 120 } })
    );
    await page.route('**/api/auth/login/2fa', async (route) => {
      const response = await page.request.post('/api/auth/login', {
        data: { username_or_email: ADMIN, password: ADMIN_PASSWORD, remember_me: false },
      });
      await route.fulfill({ response });
    });

    await page.goto(`/prompts/${ids[B]}`);
    await signInOnForm(page, ADMIN, ADMIN_PASSWORD);
    await page.locator('#totp-challenge-code').fill('123456');
    await page.locator('#totp-challenge-form button[type="submit"]').click();
    await page.waitForURL(`**/prompts/${ids[B]}`);
    await expect(paneTitle(page)).toHaveText(B);
    await page.context().close();
  });

  for (const next of ['//example.com', '/admin/users']) {
    test(`a return address of ${next} lands on the library`, async ({ browser }) => {
      const page = await freshPage(browser);
      await page.goto(`/auth/login?next=${encodeURIComponent(next)}`);
      await signInOnForm(page, ADMIN, ADMIN_PASSWORD);
      await page.waitForURL((url) => !url.pathname.startsWith('/auth/'));
      expect(path(page)).toBe('/');
      expect(new URL(page.url()).hostname).not.toBe('example.com');
      await page.context().close();
    });
  }
});

test.describe('US3: keyboard only', () => {
  test('browse, fill, copy and come back to the row', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Requires Chromium clipboard grants');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openSeeded(page);
    await searchLibrary(page, `${TOKEN}`);

    const links = page.locator('#prompts-list .row-link');
    const order = await page
      .locator('#prompts-list .prompt-item')
      .evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.id));
    const start = order.indexOf(String(ids[A]));
    // Walk to alpha from wherever the list put it.
    await links.first().focus();
    for (let step = 0; step < start; step++) await page.keyboard.press('ArrowDown');
    if (start === 0) {
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowUp');
    }
    await expect(paneTitle(page)).toHaveText(A);
    expect(path(page)).toBe(`/prompts/${ids[A]}`);

    await page.keyboard.press('Enter');
    await expect(paneTitle(page)).toBeFocused();

    const field = pane(page).locator('#pane-placeholder-0');
    for (let step = 0; step < 12; step++) {
      if (await field.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await page.keyboard.type('testers');
    const copy = pane(page).locator('.copy-btn');
    for (let step = 0; step < 12; step++) {
      if (await copy.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press('Shift+Tab');
    }
    await page.keyboard.press('Enter');
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe('Write for testers in a {TONE} voice.');

    await page.keyboard.press('Escape');
    expect(await focused(page)).toContain(A);
  });

  test('holding Down ends on the last row, and Back leaves in one step', async ({ page }) => {
    await openLibrary(page);
    const links = page.locator('#prompts-list .prompt-item[data-item-type="prompt"]');
    await expect(links.first()).toBeVisible();
    await openPrompt(page, (await links.first().getAttribute('data-nav-label'))!);

    await page.locator('#prompts-list .row-link').first().focus();
    for (let step = 0; step < 20; step++) await page.keyboard.press('ArrowDown');

    const current = page.locator('#prompts-list [aria-current="true"]');
    const label = await current.evaluate(
      (el) => el.closest<HTMLElement>('.prompt-item')!.dataset.navLabel!
    );
    await expect(paneTitle(page)).toHaveText(label);

    await page.goBack();
    await expect(pane(page)).toHaveAttribute('data-pane-state', 'nothing-selected');
    expect(path(page)).toBe('/');
  });
});

test.describe('US4: phone', () => {
  test.use({ viewport: PHONE });

  test('open, copy and come back to the same place', async ({ page }) => {
    // Enough rows to scroll, whatever the database already holds.
    const filler: number[] = [];
    for (let index = 0; index < 12; index++) {
      filler.push(await createPrompt(page, `${TOKEN} scroll ${index}`, 'Filler.'));
    }
    await openLibrary(page);
    await page.evaluate(() => window.scrollTo(0, 400));
    const scrolled = await page.evaluate(() => window.scrollY);
    expect(await horizontalScroll(page)).toBeLessThanOrEqual(0);

    const target = page.locator('#prompts-list .prompt-item[data-item-type="prompt"]').nth(6);
    const title = (await target.getAttribute('data-nav-label'))!;
    // A click scrolls the row into view first; keep the position it ends at.
    await target.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => window.scrollY);
    await target.locator('.row-link').click();

    await expect(paneTitle(page)).toHaveText(title);
    await expect(page.locator('header[role="banner"]')).toBeHidden();
    await expect(page.locator('#library-list-column')).toBeHidden();
    await expect(pane(page).locator('.copy-btn')).toBeInViewport();
    for (const selector of ['.pane-back', '.pane-menu-btn', '.copy-btn']) {
      const box = await pane(page).locator(selector).boundingBox();
      expect(box!.height, selector).toBeGreaterThanOrEqual(44);
      expect(box!.width, selector).toBeGreaterThanOrEqual(44);
    }
    expect(await horizontalScroll(page)).toBeLessThanOrEqual(0);

    await pane(page).locator('.pane-back').click();
    await expect(page.locator('#library-list-column')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);
    expect(path(page)).toBe('/');
    expect(scrolled).toBeGreaterThan(0);

    await target.locator('.row-link').click();
    await expect(paneTitle(page)).toHaveText(title);
    await page.goBack();
    await expect(page.locator('#library-list-column')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);

    await deletePrompts(page, filler);
  });

  test('a direct address opens full screen, and Back reaches the list', async ({ page }) => {
    await openLibrary(page, `/prompts/${ids[LONG]}`);
    await expect(paneTitle(page)).toHaveText(LONG);
    await expect(page.locator('#library-list-column')).toBeHidden();
    expect(await horizontalScroll(page)).toBeLessThanOrEqual(0);

    await pane(page).locator('.pane-back').click();
    await expect(page.locator('#library-list-column')).toBeVisible();
    expect(path(page)).toBe('/');

    await openLibrary(page, '/prompts/999999999');
    await expect(pane(page)).toHaveAttribute('data-pane-state', 'not-found');
    expect(await horizontalScroll(page)).toBeLessThanOrEqual(0);
  });

  test('resizing across 1024 px keeps the selection', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openLibrary(page, `/prompts/${ids[B]}`);
    await expect(paneTitle(page)).toHaveText(B);

    await page.setViewportSize(PHONE);
    await expect(paneTitle(page)).toBeVisible();
    await expect(page.locator('#library-list-column')).toBeHidden();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.locator('#library-list-column')).toBeVisible();
    await expect(paneTitle(page)).toHaveText(B);
    expect(path(page)).toBe(`/prompts/${ids[B]}`);
  });
});

test.describe('filters between 1024 and 1279 px', () => {
  test.use({ viewport: { width: 1100, height: 800 } });

  test('the toolbar hosts the one search field and the filter lists', async ({ page }) => {
    await openLibrary(page);
    await expect(page.locator('#library-filters-toolbar')).toBeVisible();
    await expect(page.locator('#search-input')).toHaveCount(1);
    await expect(page.locator('#library-filters-toolbar #search-input')).toBeVisible();

    await page.locator('#toolbar-tags-btn').click();
    await page.locator(`#toolbar-tags-panel li[data-tag="${TOKEN}"]`).click();
    await expect(page.locator('#toolbar-tags-panel')).toBeHidden();
    await expect(page.locator('#toolbar-tags-btn')).toBeFocused();
    await expect(page.locator('#toolbar-tags-btn')).toHaveAttribute('data-active', 'true');
    await expect(row(page, A)).toBeVisible();

    await page.locator('#toolbar-category-btn').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#toolbar-category-panel')).toBeHidden();
    await expect(page.locator('#toolbar-category-btn')).toBeFocused();

    await page.setViewportSize({ width: 1300, height: 800 });
    await expect(page.locator('aside #search-input')).toBeVisible();
  });
});

test.describe('US6: skills in the list', () => {
  test('click opens the skill in the pane, at its own address (#155)', async ({ page }) => {
    await openSeeded(page);
    await openPrompt(page, B);
    const skillRow = row(page, SKILL);
    await expect(skillRow.locator('.type-badge')).toBeVisible();

    await skillRow.locator('.row-link').click();
    await expect(pane(page)).toHaveAttribute('data-pane-state', 'skill');
    await expect(paneTitle(page)).toHaveText(SKILL);
    await expect(pane(page).locator('.pane-skill')).toBeVisible();
    expect(path(page)).toBe(`/prompts/${skillId}`);
    await expect(pane(page).locator('.skill-copy-btn')).toBeVisible();
    await expect(pane(page).locator('a.skill-download-btn')).toBeVisible();
    await expect(pane(page).locator('.skill-instructions')).toContainText(TOKEN);

    // Back returns to the prompt that was open before.
    await page.goBack();
    await expect(paneTitle(page)).toHaveText(B);
  });

  test('the keyboard opens a skill like a prompt', async ({ page }) => {
    await openSeeded(page);
    const links = page.locator('#prompts-list .row-link');
    const index = await page
      .locator('#prompts-list .prompt-item')
      .evaluateAll(
        (items, id) => items.findIndex((item) => (item as HTMLElement).dataset.id === id),
        String(skillId)
      );
    if (index === 0) {
      await links.nth(1).focus();
      await page.keyboard.press('ArrowUp');
    } else {
      await links.nth(index - 1).focus();
      await page.keyboard.press('ArrowDown');
    }

    await expect(pane(page)).toHaveAttribute('data-pane-state', 'skill');
    await expect(paneTitle(page)).toHaveText(SKILL);
    expect(path(page)).toBe(`/prompts/${skillId}`);

    await page.keyboard.press('Enter');
    await expect(paneTitle(page)).toBeFocused();
  });

  test('skills carry the marker in the Favorites view', async ({ page }) => {
    // Skills are favorited through their own metadata, not the prompt toggle.
    const favorite = (value: boolean) =>
      page.request.patch(`/api/skills/${skillId}`, { data: { favorite: value } });
    expect((await favorite(true)).ok()).toBe(true);
    await openLibrary(page, '/favorites');
    await expect(row(page, SKILL).locator('.type-badge')).toBeVisible();
    expect((await favorite(false)).ok()).toBe(true);
  });

  test('skills carry the marker in the Skills view', async ({ page }) => {
    await openLibrary(page, '/skills');
    const rows = page.locator('#prompts-list .prompt-item');
    await expect(rows.first()).toBeVisible();
    expect(await rows.locator('.type-badge').count()).toBe(await rows.count());
  });

  test('a skill opened from the Skills view lives at /skills/<id>', async ({ page }) => {
    await openLibrary(page, '/skills');
    await row(page, SKILL).locator('.row-link').click();
    await expect(pane(page)).toHaveAttribute('data-pane-state', 'skill');
    expect(path(page)).toBe(`/skills/${skillId}`);

    await page.reload({ waitUntil: 'networkidle' });
    await expect(paneTitle(page)).toHaveText(SKILL);
  });
});

test.describe('raw and rendered prompt text (#57)', () => {
  test('the choice renders Markdown, is remembered, and goes back to raw', async ({ page }) => {
    await openSeeded(page);
    await openPrompt(page, C);
    const raw = pane(page).locator('.pane-display-raw');
    const rendered = pane(page).locator('.pane-display-rendered');
    await expect(raw).toHaveAttribute('aria-pressed', 'true');

    await rendered.click();
    await expect(rendered).toHaveAttribute('aria-pressed', 'true');
    await expect(pane(page).locator('.pane-rendered p')).toHaveText('Third body.');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(pane(page).locator('.pane-rendered p')).toHaveText('Third body.');

    await pane(page).locator('.pane-display-raw').click();
    await expect(pane(page).locator('.pane-rendered')).toHaveCount(0);
    await expect(pane(page).locator('.pane-content')).toHaveText('Third body.');
  });
});
