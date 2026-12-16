// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Capture the README screenshots from a running disposable PromptVault.
// Run it through scripts/refresh_gallery.py (make gallery), which starts the
// app, seeds the admin account and passes the GALLERY_* variables below.
//
// To add or change a screenshot, edit the SHOTS list. Each entry's `shot` is the
// name `refresh_gallery.py --only` accepts. Keep that line format: the
// orchestrator reads the names from it.

import { chromium } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const env = (key) => {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is not set; run this through scripts/refresh_gallery.py`);
  return value;
};

const baseURL = env('GALLERY_BASE_URL');
const outputDir = env('GALLERY_OUTPUT_DIR');
const skillZip = env('GALLERY_SKILL_ZIP');
const admin = {
  username: env('GALLERY_ADMIN_USERNAME'),
  password: env('GALLERY_ADMIN_PASSWORD'),
};
const only = new Set((process.env.GALLERY_ONLY ?? '').split(',').filter(Boolean));

const DESKTOP = { viewport: { width: 1440, height: 900 } };
const MOBILE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 1,
  isMobile: true,
  hasTouch: true,
};

/** Synthetic demo content: [title, body, category, tags]. */
const PROMPTS = [
  [
    'Code review checklist',
    'Review the diff below as a senior engineer.\n\n1. Correctness: does it do what the description says?\n2. Tests: which behaviour is not covered?\n3. Risk: what could break in production?\n\nAnswer with the findings in the order you found them.\n\n[DIFF]',
    'Development',
    'review,engineering',
  ],
  [
    'Weekly status update',
    'Write a status update for {TEAM} covering the week of {DATE}.\n\nStructure: shipped, in progress, blocked, next week. Keep each bullet to one line and name an owner.',
    'Writing',
    'status,team',
  ],
  [
    'Customer interview summary',
    'Summarise the interview transcript into pains, current workarounds and the exact words the customer used. Quote at most three lines.',
    'Research',
    'research,interviews',
  ],
  [
    'Product launch announcement',
    'Draft a launch announcement for [PRODUCT]. Open with the problem it solves, give three benefits in plain language, and end with one clear call to action.',
    'Marketing',
    'launch,copywriting',
  ],
  [
    'SQL query explainer',
    'Explain the SQL query below to a new teammate. Describe each join, the filter, and what the result rows mean. Point out any query that could be slow on a large table.',
    'Development',
    'sql,engineering',
  ],
  [
    'Blog post outline',
    'Outline a blog post about [TOPIC] for an audience of practitioners. Give a working title, a hook, five sections with one sentence each, and a closing takeaway.',
    'Writing',
    'blog,outline',
  ],
  [
    'Bug report triage',
    'Read the bug report and reply with: reproducible (yes/no/unknown), severity, likely component, and the one question to ask the reporter.',
    'Development',
    'triage,bugs',
  ],
  [
    'Competitor comparison table',
    'Compare [PRODUCT] with the three competitors below in a table: pricing, strengths, weaknesses and who each is best for.',
    'Marketing',
    'competitors,analysis',
  ],
];
const HISTORY_TITLE = 'Code review checklist';
// Each revision is the complete prompt text, so the library always shows a full prompt.
const REVIEW_INTRO = 'Review the diff below as a senior engineer.\n\n';
const REVIEW_QUESTIONS =
  '1. Correctness: does it do what the description says?\n2. Tests: which behaviour is not covered?\n';
const HISTORY_REVISIONS = [
  [
    'Add the severity ordering',
    `${REVIEW_INTRO}${REVIEW_QUESTIONS}3. Risk: what could break in production?\n\nAnswer with the findings in order of severity.\n\n[DIFF]`,
  ],
  [
    'Ask for a verdict first',
    `${REVIEW_INTRO}${REVIEW_QUESTIONS}3. Risk: what could break in production?\n\nAnswer with a short verdict first, then the findings in order of severity.\n\n[DIFF]`,
  ],
  [
    'Cover production risk',
    `${REVIEW_INTRO}${REVIEW_QUESTIONS}3. Risk: what could break in production, and how would we notice?\n\nAnswer with a short verdict first, then the findings in order of severity.\n\n[DIFF]`,
  ],
];
const TRASHED = ['Bug report triage', 'Competitor comparison table'];

const jpeg = (name, options = {}) => ({
  path: path.join(outputDir, name),
  type: 'jpeg',
  quality: 82,
  animations: 'disabled',
  ...options,
});

async function settle(page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function ok(response, what) {
  if (!response.ok())
    throw new Error(`${what} failed: ${response.status()} ${await response.text()}`);
  return response;
}

/** Create the demo content through the API and return what the shots need. */
async function seedDemo(request) {
  const ids = {};
  for (const [title, prompt, category, tags] of PROMPTS) {
    const response = await ok(
      await request.post('/api/prompts', { multipart: { title, prompt, category, tags } }),
      `create ${title}`
    );
    ids[title] = (await response.json()).prompt_id;
  }
  const [, , category, tags] = PROMPTS.find(([title]) => title === HISTORY_TITLE);
  for (const [commit_message, prompt] of HISTORY_REVISIONS) {
    await ok(
      await request.put(`/api/prompts/${ids[HISTORY_TITLE]}`, {
        multipart: { title: HISTORY_TITLE, prompt, category, tags, commit_message },
      }),
      `revise ${HISTORY_TITLE}`
    );
  }
  // Give categories and tags distinct colours, as a real library would have.
  const PALETTE = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#db2777', '#0891b2'];
  for (const kind of ['categories', 'tags']) {
    const { items } = await (
      await ok(await request.get(`/api/${kind}/manage`), `list ${kind}`)
    ).json();
    for (const [index, item] of items.entries()) {
      await ok(
        await request.put(`/api/${kind}/${item.id}`, {
          data: { color: PALETTE[index % PALETTE.length] },
        }),
        `colour ${item.name}`
      );
    }
  }
  await ok(
    await request.post('/api/skills/import', {
      multipart: {
        archive: {
          name: 'meeting-notes.zip',
          mimeType: 'application/zip',
          buffer: await readFile(skillZip),
        },
      },
    }),
    'import skill'
  );
  for (const [username, role] of [
    ['bob', 'editor'],
    ['carol', 'viewer'],
    ['dan', 'viewer'],
  ]) {
    await ok(
      await request.post('/api/admin/users', {
        data: {
          username,
          email: `${username}@example.com`,
          password: 'Gallery-Demo-Password123!',
          confirm_password: 'Gallery-Demo-Password123!',
          role,
          email_verified: true,
        },
      }),
      `create user ${username}`
    );
  }
  // Backup names allow only letters, digits, underscores and hyphens.
  for (const name of ['before-tag-cleanup', 'weekly-snapshot']) {
    await ok(await request.post('/api/backups', { multipart: { name } }), `backup ${name}`);
  }
  // Delete last so the Trash holds them and the library does not.
  for (const title of TRASHED) {
    await ok(await request.delete(`/api/prompts/${ids[title]}`), `trash ${title}`);
  }
  return { ids };
}

const SHOTS = [
  {
    shot: 'loginpage',
    file: 'promptvault_loginpage.jpg',
    profile: 'anonymous',
    open: (page) => page.goto('/auth/login'),
  },
  {
    shot: 'main_page',
    file: 'promptvault_main_page.jpg',
    profile: 'desktop',
    open: (page, { ids }) => page.goto(`/prompts/${ids[HISTORY_TITLE]}`),
  },
  {
    shot: 'prompt_editor',
    file: 'promptvault_prompt_editor.jpg',
    profile: 'desktop',
    open: (page, { ids }) => page.goto(`/prompts/${ids['Weekly status update']}/edit`),
  },
  {
    shot: 'version_history',
    file: 'promptvault_version_history.jpg',
    profile: 'desktop',
    open: async (page, { ids }) => {
      await page.goto(`/prompts/${ids[HISTORY_TITLE]}?tab=history`);
      // Each timeline entry is itself the button that selects the version.
      const older = page.locator('[data-version-id]').nth(1);
      await older.waitFor();
      await older.click();
    },
  },
  {
    shot: 'import_export',
    file: 'promptvault_import_export.jpg',
    profile: 'desktop',
    open: (page) => page.goto('/import-export'),
  },
  {
    shot: 'backup',
    file: 'promptvault_backup.jpg',
    profile: 'desktop',
    fullPage: true,
    open: (page) => page.goto('/backup-management'),
  },
  {
    shot: 'user_profile',
    file: 'promptvault_user_profile.jpg',
    profile: 'desktop',
    open: (page) => page.goto('/auth/profile'),
  },
  {
    shot: 'admin_users',
    file: 'promptvault_admin_user_mgmt.jpg',
    profile: 'desktop',
    open: (page) => page.goto('/admin/users'),
  },
  {
    shot: 'organize',
    file: 'promptvault_organize.jpg',
    profile: 'desktop',
    open: (page) => page.goto('/organize'),
  },
  {
    shot: 'trash',
    file: 'promptvault_trash.jpg',
    profile: 'desktop',
    open: async (page) => {
      await page.goto('/?open=trash');
      await page.getByText(TRASHED[0]).first().waitFor();
    },
  },
  {
    shot: 'main_page_mobile',
    file: 'mobile/promptvault_main_page_mobile.jpg',
    profile: 'mobile',
    open: (page) => page.goto('/'),
  },
  {
    shot: 'main_page_mobile_menu',
    file: 'mobile/promptvault_main_page_mobile_menu.jpg',
    profile: 'mobile',
    open: async (page) => {
      await page.goto('/');
      await page.locator('#mobile-menu-toggle').click();
      await page.locator('#mobile-sidebar').waitFor({ state: 'visible' });
    },
  },
  {
    shot: 'organize_mobile',
    file: 'mobile/promptvault_organize_mobile.jpg',
    profile: 'mobile',
    open: (page) => page.goto('/organize'),
  },
  {
    shot: 'backup_mobile',
    file: 'mobile/promptvault_backup_mobile.jpg',
    profile: 'mobile',
    fullPage: true,
    open: (page) => page.goto('/backup-management'),
  },
  {
    shot: 'backup_dark_mobile',
    file: 'mobile/promptvault_backup_dark_mobile.jpg',
    profile: 'mobileDark',
    fullPage: true,
    open: (page) => page.goto('/backup-management'),
  },
  {
    shot: 'admin_users_mobile',
    file: 'mobile/promptvault_admin_users_mobile.jpg',
    profile: 'mobile',
    open: (page) => page.goto('/admin/users'),
  },
];

const PROFILES = {
  anonymous: { ...DESKTOP, signedIn: false },
  desktop: { ...DESKTOP, signedIn: true },
  mobile: { ...MOBILE, signedIn: true },
  mobileDark: { ...MOBILE, colorScheme: 'dark', signedIn: true },
};

const browser = await chromium.launch();
let failed = 0;
try {
  const signIn = await browser.newContext({ baseURL, ...DESKTOP });
  const page = await signIn.newPage();
  await page.goto('/auth/login', { waitUntil: 'networkidle' });
  await page.locator('#username-or-email').fill(admin.username);
  await page.locator('#password').fill(admin.password);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith('/auth/')),
    page.locator('#login-form button[type="submit"]').click(),
  ]);
  const demo = await seedDemo(signIn.request);
  const storageState = await signIn.storageState();
  await signIn.close();

  for (const shot of SHOTS) {
    if (only.size > 0 && !only.has(shot.shot)) continue;
    const { signedIn, ...contextOptions } = PROFILES[shot.profile];
    const context = await browser.newContext({
      baseURL,
      ...contextOptions,
      ...(signedIn ? { storageState } : {}),
    });
    try {
      const shotPage = await context.newPage();
      await mkdir(path.dirname(path.join(outputDir, shot.file)), { recursive: true });
      await shot.open(shotPage, demo);
      await settle(shotPage);
      await shotPage.screenshot(jpeg(shot.file, { fullPage: shot.fullPage ?? false }));
      console.log(`captured ${shot.file}`);
    } catch (error) {
      failed += 1;
      console.error(`FAILED ${shot.shot}: ${error.message}`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
process.exit(failed === 0 ? 0 : 1);
