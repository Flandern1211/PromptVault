// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect, request as playwrightRequest, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { adminCredentials } from '../e2e/fixtures/auth';

type Frame = {
  t: number;
  text: string;
  lang: string;
  htmlClass: string;
  visibility: string;
  bodyBg: string;
  htmlBg: string;
  newLabel: string;
  loginTitle: string;
  languageValue: string;
  languageText: string;
};

const ENGLISH_SHELL = /\b(Settings|Account|Library|Sign in)\b/;
const DARK_CANVAS = 'rgb(11, 15, 20)';
const LIGHT_CANVAS = 'rgb(247, 248, 250)';

test.use({ locale: 'en-US', trace: 'on', video: 'on' });

async function patchAdminTheme(baseURL: string | undefined, theme: string): Promise<string> {
  if (!baseURL) throw new Error('baseURL is required');
  const api = await playwrightRequest.newContext({ baseURL });
  try {
    const login = await api.post('/api/auth/login', {
      data: { username_or_email: adminCredentials.username, password: adminCredentials.password },
    });
    expect(login.ok(), 'admin API login failed').toBeTruthy();
    const { access_token: token } = (await login.json()) as { access_token: string };
    const headers = { Authorization: `Bearer ${token}` };
    const current = await api.get('/api/auth/me', { headers });
    expect(current.ok(), 'reading admin theme failed').toBeTruthy();
    const previous = ((await current.json()) as { theme?: string }).theme ?? 'system';
    const patched = await api.patch('/api/auth/me', { headers, data: { theme } });
    expect(patched.ok(), 'updating admin theme failed').toBeTruthy();
    return previous;
  } finally {
    await api.dispose();
  }
}

let previousAdminTheme: string | undefined;

test.afterEach(async ({ baseURL }) => {
  if (previousAdminTheme !== undefined) {
    await patchAdminTheme(baseURL, previousAdminTheme);
    previousAdminTheme = undefined;
  }
});

test('zh-CN first paint and navigation never flash English or the light canvas', async ({
  browser,
  baseURL,
}) => {
  previousAdminTheme = await patchAdminTheme(baseURL, 'dark');
  const context = await browser.newContext({ baseURL, locale: 'en-US' });
  const page = await context.newPage();
  const output = test.info().outputPath('first-paint-evidence');
  fs.mkdirSync(output, { recursive: true });

  await context.addInitScript(() => {
    window.localStorage.setItem('i18nextLng', 'zh-CN');
    window.localStorage.setItem('promptvault.theme', 'dark');
    const samples: Frame[] = [];
    let previous = '';
    const sample = (): void => {
      const body = document.body;
      if (!body) {
        requestAnimationFrame(sample);
        return;
      }
      const style = getComputedStyle(body);
      const htmlStyle = getComputedStyle(document.documentElement);
      const languageSelector = document.querySelector<HTMLSelectElement>('.language-selector');
      const frame: Frame = {
        t: Math.round(performance.now()),
        text: body.innerText,
        lang: document.documentElement.lang,
        htmlClass: document.documentElement.className,
        visibility: style.visibility,
        bodyBg: style.backgroundColor,
        htmlBg: htmlStyle.backgroundColor,
        newLabel: document.getElementById('new-menu-btn')?.textContent?.trim() ?? '',
        loginTitle: document.querySelector('h1')?.textContent?.trim() ?? '',
        languageValue: languageSelector?.value ?? '',
        languageText: languageSelector?.selectedOptions[0]?.textContent?.trim() ?? '',
      };
      const signature = JSON.stringify(frame);
      if (signature !== previous) {
        samples.push(frame);
        previous = signature;
      }
      (window as unknown as { __flashFrames: Frame[] }).__flashFrames = samples;
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });

  await page.route('**/static/dist/*.css', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });

  await page.route('**/static/locales/zh-CN.json', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });

  const cdp = await context.newCDPSession(page);
  let paintIndex = 0;
  cdp.on('Page.screencastFrame', (event) => {
    if (paintIndex < 20) {
      fs.writeFileSync(
        path.join(output, `paint-${String(paintIndex).padStart(3, '0')}.png`),
        Buffer.from(event.data, 'base64')
      );
      paintIndex += 1;
    }
    void cdp.send('Page.screencastFrameAck', { sessionId: event.sessionId });
  });
  await cdp.send('Page.startScreencast', {
    format: 'png',
    everyNthFrame: 1,
    maxWidth: 1280,
    maxHeight: 800,
  });

  const readFrames = async (): Promise<Frame[]> =>
    page.evaluate(() => (window as unknown as { __flashFrames: Frame[] }).__flashFrames ?? []);
  const visible = (frames: Frame[]): Frame[] =>
    frames.filter((frame) => frame.visibility !== 'hidden');
  const saveEvidence = (name: string, frames: Frame[]): void => {
    fs.writeFileSync(path.join(output, `${name}.json`), JSON.stringify(frames, null, 2));
  };

  const localeResponse = page.waitForResponse((response) =>
    response.url().includes('/static/locales/zh-CN.json')
  );
  await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('h1')).toHaveText('登录');
  await page.screenshot({ path: path.join(output, 'login-first-frame.png') });
  const loginFrames = visible(await readFrames());
  saveEvidence('login-frames', loginFrames);
  expect(loginFrames[0]?.htmlBg).toBe(DARK_CANVAS);
  expect(loginFrames.filter((frame) => ENGLISH_SHELL.test(frame.text))).toEqual([]);
  expect(
    loginFrames.filter((frame) => frame.languageValue !== 'zh-CN' || frame.languageText !== '中文')
  ).toEqual([]);
  expect(
    loginFrames.filter((frame) => frame.bodyBg === LIGHT_CANVAS || frame.htmlBg === LIGHT_CANVAS)
  ).toEqual([]);

  // Static SSR is already localized; wait for hydration before exercising behavior.
  await localeResponse;
  await expect(page.locator('.language-selector').first()).toHaveValue('zh-CN', {
    timeout: 10000,
  });
  await page.locator('#username-or-email').fill(adminCredentials.username);
  await page.locator('#password').fill(adminCredentials.password);
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/auth/login') && response.request().method() === 'POST'
    ),
    page.locator('#login-form button[type="submit"]').click(),
  ]);
  await page.waitForURL('**/');
  await expect(page.locator('#new-menu-btn')).toContainText('新建');
  await page.screenshot({ path: path.join(output, 'library-first-frame.png') });
  const libraryFrames = visible(await readFrames());
  saveEvidence('library-frames', libraryFrames);
  expect(libraryFrames[0]?.htmlBg).toBe(DARK_CANVAS);
  expect(libraryFrames.filter((frame) => ENGLISH_SHELL.test(frame.text))).toEqual([]);
  expect(
    libraryFrames.filter((frame) => frame.bodyBg === LIGHT_CANVAS || frame.htmlBg === LIGHT_CANVAS)
  ).toEqual([]);

  await page.locator('#new-menu-btn').click();
  await page.locator('#settings-menu-btn').click();
  await page.locator('#theme-toggle').click();
  await page.waitForTimeout(200);
  const interactionFrames = visible(await readFrames());
  saveEvidence('interaction-frames', interactionFrames);
  expect(interactionFrames.filter((frame) => ENGLISH_SHELL.test(frame.text))).toEqual([]);

  await page.locator('aside[role="complementary"] a[href="/favorites"]').click();
  await page.waitForURL('**/favorites');
  await expect(page.locator('#library-view-title')).toContainText('收藏');
  const navigationFrames = visible(await readFrames());
  saveEvidence('navigation-frames', navigationFrames);
  expect(navigationFrames.filter((frame) => ENGLISH_SHELL.test(frame.text))).toEqual([]);

  await cdp.send('Page.stopScreencast');
  await context.close();
});
