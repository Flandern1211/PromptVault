// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// @ts-nocheck

/**
 * Accessibility checks for the app shell (spec 012, user story 3).
 *
 * Covers FR-018 to FR-021, FR-028, FR-029, FR-031 and FR-033:
 * - every item that leads to a page is a real link (never a button),
 * - exactly one current location, shown by more than colour,
 * - the current-location cue survives forced-colors mode,
 * - tab order starts at the skip link and every stop shows the focus ring,
 * - pointer targets in the bar are at least 24 by 24 CSS px,
 * - the Primary and Admin sections navs are labelled landmarks and the
 *   Settings and Account panels are disclosure controls with aria-expanded,
 * - in dark theme the current-location underline holds 3:1 against the surface
 *   it sits on (the header and the Admin sections band), text holds 4.5:1,
 * - axe (WCAG 2 A and AA) finds nothing in the shell on every signed-in page
 *   type, with the Settings and Account menus open and with the 390 px drawer open.
 *
 * Runs as the admin account so that the Admin entry and the Admin sections
 * band are present. Needs ACCESSIBILITY_BASE_URL and the ACCESSIBILITY_ADMIN_*
 * variables (see tests/accessibility/RUN_TESTS.md).
 */

import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { SHELL_PAGES } from '../e2e/helpers/sign-in';
import { authenticatedAdminTest, navigateToProtectedRoute } from './fixtures/auth.js';

const test = authenticatedAdminTest;

const LIBRARY_VIEWS = [
  { path: '/', view: 'library' },
  { path: '/favorites', view: 'favorites' },
  { path: '/shared', view: 'shared' },
  { path: '/skills', view: 'skills' },
];

const SETTINGS_PAGES = [
  { path: '/organize', item: 'organize' },
  { path: '/manage-categories', item: 'categories' },
  { path: '/manage-tags', item: 'tags' },
  { path: '/import-export', item: 'import-export' },
  { path: '/backup-management', item: 'backups' },
  { path: '/auth/profile', item: 'profile' },
];

const ADMIN_PAGES = [
  { path: '/admin/users', item: 'admin-users' },
  { path: '/admin/sessions', item: 'admin-sessions' },
];

const ALL_PAGES = [
  ...LIBRARY_VIEWS.map((p) => p.path),
  ...SETTINGS_PAGES.map((p) => p.path),
  ...ADMIN_PAGES.map((p) => p.path),
];

/** Destinations that the shell must expose as links (Admin and Documentation included). */
const EXPECTED_HREFS = [
  '/',
  '/favorites',
  '/shared',
  '/skills',
  '/manage-categories',
  '/manage-tags',
  '/import-export',
  '/backup-management',
  '/auth/profile',
  '/admin/users',
];

/** Buttons the shell may legitimately contain: they toggle something or run an action, none navigates. */
const ALLOWED_BUTTON_IDS = new Set([
  'new-menu-btn',
  'new-prompt-btn',
  'import-skill-btn',
  'settings-menu-btn',
  'account-menu-btn',
  'mobile-menu-toggle',
  'mobile-search-toggle',
  'sidebar-close',
  'logout-btn',
  'logout-btn-mobile',
]);

/** Opens a signed-in page and waits for the shell header. */
async function gotoShellPage(page, path) {
  await navigateToProtectedRoute(page, path);
  await expect(page.locator('header[role="banner"]')).toBeVisible();
}

/** Computed underline (border-bottom) and weight of a shell item. */
async function underlineOf(locator) {
  return locator.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      width: parseFloat(s.borderBottomWidth),
      style: s.borderBottomStyle,
      color: s.borderBottomColor,
      fontWeight: Number(s.fontWeight),
    };
  });
}

function isTransparent(color) {
  return color === 'transparent' || /rgba?\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)/.test(color);
}

function hasVisibleUnderline(u) {
  return u.width >= 2 && u.style !== 'none' && u.style !== 'hidden' && !isTransparent(u.color);
}

/**
 * Computed colours of an element: its border-bottom and text colours and the
 * background it is painted on (every ancestor background composited, so a
 * translucent tint over the surface is measured as the eye sees it). Colours
 * are normalised to sRGB through a canvas because Tailwind 4 emits oklch().
 */
async function paintedColors(locator) {
  return locator.evaluate((el) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = (css) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: a / 255 };
    };
    const over = (top, bottom) => {
      const a = top.a + bottom.a * (1 - top.a);
      if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
      const mix = (t, b2) => (t * top.a + b2 * bottom.a * (1 - top.a)) / a;
      return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
    };
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      layers.push(rgba(getComputedStyle(n).backgroundColor));
    }
    // Paint from the root down; assume a white canvas under everything.
    let surface = { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) surface = over(layer, surface);
    const style = getComputedStyle(el);
    const border = over(rgba(style.borderBottomColor), surface);
    const text = over(rgba(style.color), surface);
    return { surface, border, text, borderWidth: parseFloat(style.borderBottomWidth) };
  });
}

function luminance({ r, g, b }) {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Readable axe summary so a failure names the rule, the impact and the offending nodes. */
function describeViolations(violations) {
  return violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.map((n) => ({ target: n.target.join(' '), summary: n.failureSummary })),
  }));
}

/** Axe over the shell only (the page header and, when asked, the drawer), WCAG 2 A and AA. */
async function shellViolations(page, { drawer = false } = {}) {
  let builder = new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .include('header[role="banner"]');
  if (drawer) builder = builder.include('#mobile-sidebar');
  const results = await builder.analyze();
  return describeViolations(results.violations);
}

test.describe('@regression-a11y App shell navigation', () => {
  test.describe('@regression-a11y Items that lead to a page are links (FR-018)', () => {
    for (const path of ALL_PAGES) {
      test(`${path}: every destination is an <a href>, no navigation button`, async ({
        authenticatedPage: page,
      }) => {
        await gotoShellPage(page, path);

        const report = await page.evaluate((expected) => {
          const scope = [
            ...document.querySelectorAll('header[role="banner"], aside#mobile-sidebar'),
          ];
          const hrefs = new Set();
          for (const root of scope) {
            for (const a of root.querySelectorAll('a[href]')) {
              hrefs.add(new URL(a.getAttribute('href'), location.origin).pathname);
            }
          }
          const buttons = [];
          for (const root of scope) {
            for (const b of root.querySelectorAll('button, [role="button"]')) {
              buttons.push({
                id: b.id,
                isLanguage: b.classList.contains('language-option'),
                text: (b.textContent || '').trim().replace(/\s+/g, ' '),
                onclick: b.hasAttribute('onclick'),
                tag: b.tagName.toLowerCase(),
              });
            }
          }
          const missing = expected.filter((p) => !hrefs.has(p));
          // role="link" on a non-anchor or an empty / "#" href would defeat middle click and copy link.
          const fakeLinks = [
            ...document.querySelectorAll('header [role="link"], aside [role="link"]'),
          ].map((n) => n.outerHTML.slice(0, 80));
          const emptyHrefs = scope.flatMap((root) =>
            [...root.querySelectorAll('a')]
              .filter((a) => !a.getAttribute('href') || a.getAttribute('href') === '#')
              .map((a) => a.outerHTML.slice(0, 80))
          );
          return { missing, buttons, fakeLinks, emptyHrefs };
        }, EXPECTED_HREFS);

        expect(report.missing, 'destinations missing as links').toEqual([]);
        expect(report.fakeLinks).toEqual([]);
        expect(report.emptyHrefs).toEqual([]);
        for (const b of report.buttons) {
          expect(b.tag).toBe('button');
          expect(b.onclick, `button ${b.id || b.text} navigates through onclick`).toBe(false);
          expect(
            ALLOWED_BUTTON_IDS.has(b.id) || b.isLanguage,
            `unexpected shell button "${b.id || b.text}"`
          ).toBe(true);
        }
      });
    }

    test('the Documentation link is an external link', async ({ authenticatedPage: page }) => {
      await gotoShellPage(page, '/');
      const href = await page.locator('header [data-docs-portal-link]').getAttribute('href');
      expect(href).toBeTruthy();
      expect(href).toMatch(/^https?:\/\//);
    });
  });

  test.describe('@regression-a11y Current location (FR-019, FR-033)', () => {
    for (const { path, view } of LIBRARY_VIEWS) {
      test(`${path}: exactly one aria-current="page" and it is not colour alone`, async ({
        authenticatedPage: page,
      }) => {
        await gotoShellPage(page, path);
        await expect(page.locator('main#main-content')).toHaveAttribute('data-library-view', view);

        const current = page.locator('header nav[aria-label="Primary"] [aria-current="page"]');
        await expect(current).toHaveCount(1);
        expect(new URL(await current.getAttribute('href'), page.url()).pathname).toBe(path);
        // Nothing else in the bar claims to be the current page.
        await expect(page.locator('header [aria-current="page"]')).toHaveCount(1);

        const sibling = page
          .locator('header nav[aria-label="Primary"] a:not([aria-current="page"])')
          .first();
        const cur = await underlineOf(current);
        const sib = await underlineOf(sibling);

        // Bold versus regular.
        expect(cur.fontWeight).toBeGreaterThan(sib.fontWeight);
        // A visible 2 px underline on the current item and none on the sibling
        // (the sibling keeps the border box but it is transparent, so nothing shifts).
        expect(hasVisibleUnderline(cur)).toBe(true);
        expect(hasVisibleUnderline(sib)).toBe(false);
        expect(cur.color).not.toBe(sib.color);
      });
    }

    for (const { path, item } of SETTINGS_PAGES) {
      test(`${path}: marks the Settings trigger and its menu entry, nothing in the four views`, async ({
        authenticatedPage: page,
      }) => {
        await page.setViewportSize({ width: 1280, height: 900 });
        await gotoShellPage(page, path);

        await expect(page.locator('header nav[aria-label="Primary"] [aria-current]')).toHaveCount(
          0
        );

        const trigger = page.locator('#settings-menu-btn');
        await expect(trigger).toHaveAttribute('data-section', 'current');
        const sectionUnderline = await underlineOf(trigger);
        expect(hasVisibleUnderline(sectionUnderline)).toBe(true);
        const accountUnderline = await underlineOf(page.locator('#account-menu-btn'));
        expect(hasVisibleUnderline(accountUnderline)).toBe(false);
        expect(sectionUnderline.fontWeight).toBeGreaterThan(accountUnderline.fontWeight);

        // The matching entry is marked in the menu that lists it (Profile is in both menus).
        const href = path;
        await trigger.click();
        const entry = page.locator(`#settings-menu a[href="${href}"]`);
        await expect(entry).toHaveAttribute('aria-current', 'page');
        await expect(entry.locator('[data-shell-check]')).toBeVisible();
        await expect(page.locator('#settings-menu [aria-current]')).toHaveCount(1);
        expect(item).toBeTruthy();
      });
    }

    for (const { path, item } of ADMIN_PAGES) {
      test(`${path}: marks Settings, the Admin entry and one Admin sections tab`, async ({
        authenticatedPage: page,
      }) => {
        await page.setViewportSize({ width: 1280, height: 900 });
        await gotoShellPage(page, path);

        await expect(page.locator('header nav[aria-label="Primary"] [aria-current]')).toHaveCount(
          0
        );
        await expect(page.locator('#settings-menu-btn')).toHaveAttribute('data-section', 'current');

        const band = page.locator('header nav[aria-label="Admin sections"]');
        await expect(band).toBeVisible();
        const tab = band.locator('[aria-current="page"]');
        await expect(tab).toHaveCount(1);
        expect(new URL(await tab.getAttribute('href'), page.url()).pathname).toBe(path);

        const bandCur = await underlineOf(tab);
        const bandSibling = await underlineOf(band.locator('a:not([aria-current="page"])').first());
        expect(hasVisibleUnderline(bandCur)).toBe(true);
        expect(hasVisibleUnderline(bandSibling)).toBe(false);
        expect(bandCur.fontWeight).toBeGreaterThan(bandSibling.fontWeight);

        await page.locator('#settings-menu-btn').click();
        const adminEntry = page.locator('#settings-menu #admin-btn a');
        await expect(adminEntry).toBeVisible();
        await expect(adminEntry).toHaveAttribute('aria-current', 'true');
        await expect(adminEntry.locator('[data-shell-check]')).toBeVisible();
        expect(item).toBeTruthy();
      });
    }

    test('the Admin entry is revealed for an admin on a library page', async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await gotoShellPage(page, '/');
      await page.locator('#settings-menu-btn').click();
      await expect(page.locator('#settings-menu #admin-btn a')).toBeVisible();
      await expect(page.locator('#settings-menu #admin-btn a')).not.toHaveAttribute(
        'aria-current',
        /.*/
      );
    });
  });

  test.describe('@regression-a11y Forced colors (FR-033)', () => {
    test.beforeEach(async ({ authenticatedPage: page }) => {
      await page.emulateMedia({ forcedColors: 'active' });
    });

    for (const path of ['/favorites', '/skills']) {
      test(`${path}: the current underline stays visible and uses Highlight`, async ({
        authenticatedPage: page,
      }) => {
        await gotoShellPage(page, path);
        const forced = await page.evaluate(() => matchMedia('(forced-colors: active)').matches);
        expect(forced).toBe(true);

        const current = page.locator('header nav[aria-label="Primary"] [aria-current="page"]');
        const sibling = page
          .locator('header nav[aria-label="Primary"] a:not([aria-current="page"])')
          .first();
        const cur = await underlineOf(current);
        const sib = await underlineOf(sibling);

        expect(hasVisibleUnderline(cur)).toBe(true);
        expect(cur.fontWeight).toBeGreaterThan(sib.fontWeight);
        // The cue must not be the same as the sibling's border (colour or visibility differs).
        expect(cur.color).not.toBe(sib.color);

        const highlight = await page.evaluate(() => {
          const probe = document.createElement('i');
          probe.style.color = 'Highlight';
          document.body.appendChild(probe);
          const value = getComputedStyle(probe).color;
          probe.remove();
          return value;
        });
        expect(cur.color).toBe(highlight);
      });
    }

    test('a settings page keeps the Settings underline and the Admin tab underline', async ({
      authenticatedPage: page,
    }) => {
      await gotoShellPage(page, '/backup-management');
      const settings = await underlineOf(page.locator('#settings-menu-btn'));
      const account = await underlineOf(page.locator('#account-menu-btn'));
      expect(hasVisibleUnderline(settings)).toBe(true);
      expect(settings.color).not.toBe(account.color);

      await gotoShellPage(page, '/admin/sessions');
      const tab = await underlineOf(
        page.locator('header nav[aria-label="Admin sections"] [aria-current="page"]')
      );
      expect(hasVisibleUnderline(tab)).toBe(true);
    });

    test('the current drawer row keeps a Highlight outline at 390 px', async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize({ width: 390, height: 800 });
      await gotoShellPage(page, '/favorites');
      await page.locator('#mobile-menu-toggle').click();
      const row = page.locator('#mobile-sidebar [aria-current="page"]');
      await expect(row).toHaveCount(1);
      await expect(row).toBeVisible();

      const outline = await row.evaluate((el) => {
        const s = getComputedStyle(el);
        const probe = document.createElement('i');
        probe.style.color = 'Highlight';
        document.body.appendChild(probe);
        const highlight = getComputedStyle(probe).color;
        probe.remove();
        return {
          style: s.outlineStyle,
          width: parseFloat(s.outlineWidth),
          color: s.outlineColor,
          highlight,
          weight: Number(s.fontWeight),
        };
      });
      expect(outline.style).not.toBe('none');
      expect(outline.width).toBeGreaterThanOrEqual(2);
      expect(outline.color).toBe(outline.highlight);
      expect(outline.weight).toBeGreaterThanOrEqual(600);
    });

    test('the focus ring is still an outline in forced-colors mode', async ({
      authenticatedPage: page,
    }) => {
      await gotoShellPage(page, '/favorites');
      await page.keyboard.press('Tab');
      const ring = await page.evaluate(() => {
        const s = getComputedStyle(document.activeElement);
        return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
      });
      expect(ring.style).not.toBe('none');
      expect(ring.width).toBeGreaterThanOrEqual(3);
    });
  });

  test.describe('@regression-a11y Keyboard (FR-020)', () => {
    test('tab order starts at the skip link and every shell stop shows the focus ring', async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await gotoShellPage(page, '/favorites');

      const stops = [];
      for (let i = 0; i < 20; i += 1) {
        await page.keyboard.press('Tab');
        const info = await page.evaluate(() => {
          const el = document.activeElement;
          if (!el || el === document.body) return null;
          const s = getComputedStyle(el);
          return {
            inHeader: !!el.closest('header[role="banner"]'),
            inDrawer: !!el.closest('#mobile-sidebar'),
            inMain: !!el.closest('main'),
            isSkip: el.classList.contains('skip-link'),
            label:
              el.id || el.getAttribute('aria-label') || (el.textContent || '').trim().slice(0, 30),
            outlineStyle: s.outlineStyle,
            outlineWidth: parseFloat(s.outlineWidth),
            visible: el.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
          };
        });
        expect(info, `tab stop ${i + 1} lost focus`).not.toBeNull();
        stops.push(info);
        if (info.inMain) break;
      }

      expect(stops[0].isSkip, 'first tab stop must be the skip link').toBe(true);
      const shellStops = stops.filter((s) => s.inHeader || s.isSkip);
      // skip link, logo, 4 primary items, New, Settings, Account
      expect(shellStops.length).toBeGreaterThanOrEqual(9);
      for (const stop of shellStops) {
        expect(stop.visible, `${stop.label} is focusable but not visible`).toBe(true);
        expect(stop.outlineStyle, `${stop.label} has no focus ring`).not.toBe('none');
        expect(stop.outlineWidth, `${stop.label} focus ring too thin`).toBeGreaterThanOrEqual(3);
      }
      // The drawer is out of the tab order at desktop width (FR-028).
      expect(stops.some((s) => s.inDrawer)).toBe(false);
    });

    test('the drawer links are out of the tab order and the accessibility tree at 1280 px', async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await gotoShellPage(page, '/');
      const state = await page.evaluate(() => {
        const aside = document.getElementById('mobile-sidebar');
        return {
          visible: aside.checkVisibility(),
          inert: aside.hasAttribute('inert'),
        };
      });
      expect(state.visible).toBe(false);
      await expect(page.locator('#mobile-menu-toggle')).toBeHidden();
    });

    test('below 768 px the desktop navigation is removed and the drawer trigger is exposed', async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize({ width: 390, height: 800 });
      await gotoShellPage(page, '/');
      await expect(page.locator('header nav[aria-label="Primary"]')).toBeHidden();
      await expect(page.locator('#settings-menu-btn')).toBeHidden();
      await expect(page.locator('#account-menu-btn')).toBeHidden();
      await expect(page.locator('#mobile-menu-toggle')).toBeVisible();
    });
  });

  test.describe('@regression-a11y Pointer targets (FR-031)', () => {
    for (const width of [1280, 1024, 768, 390]) {
      test(`${width} px: every visible control in the bar is at least 24 by 24 CSS px`, async ({
        authenticatedPage: page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        await gotoShellPage(page, '/admin/users');

        const small = await page.evaluate(() => {
          const out = [];
          const controls = document.querySelectorAll(
            'header[role="banner"] a[href], header[role="banner"] button'
          );
          for (const el of controls) {
            if (!el.checkVisibility()) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 24 || r.height < 24) {
              out.push({
                label: el.id || el.getAttribute('aria-label') || (el.textContent || '').trim(),
                width: Math.round(r.width),
                height: Math.round(r.height),
              });
            }
          }
          return out;
        });
        expect(small, 'targets under 24 x 24 CSS px').toEqual([]);
      });
    }
  });

  test.describe('@regression-a11y Landmarks and disclosure controls (FR-021, FR-028)', () => {
    test('Primary and Admin sections are labelled nav landmarks with distinct labels', async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await gotoShellPage(page, '/admin/users');

      const labels = await page.evaluate(() =>
        [...document.querySelectorAll('nav')]
          .filter((n) => n.checkVisibility())
          .map((n) => n.getAttribute('aria-label'))
      );
      expect(labels).toContain('Primary');
      expect(labels).toContain('Admin sections');
      for (const label of labels) {
        expect((label || '').trim(), 'every visible nav needs a label').not.toBe('');
      }
      expect(new Set(labels).size).toBe(labels.length);

      await expect(page.locator('header[role="banner"]')).toHaveCount(1);
      await expect(page.locator('main#main-content')).toHaveCount(1);
    });

    test('the Admin sections nav only exists on admin pages', async ({
      authenticatedPage: page,
    }) => {
      await gotoShellPage(page, '/manage-tags');
      await expect(page.locator('nav[aria-label="Admin sections"]')).toHaveCount(0);
    });

    for (const { trigger, panel, name } of [
      { trigger: '#settings-menu-btn', panel: '#settings-menu', name: 'Settings' },
      { trigger: '#account-menu-btn', panel: '#account-menu', name: 'Account' },
    ]) {
      test(`${name}: trigger exposes aria-expanded and controls a labelled panel`, async ({
        authenticatedPage: page,
      }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await gotoShellPage(page, '/');

        const button = page.locator(trigger);
        const target = page.locator(panel);
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await expect(button).toHaveAttribute('aria-controls', panel.slice(1));
        await expect(target).toBeHidden();

        const accessibleName = await button.evaluate((el) =>
          (el.getAttribute('aria-label') || el.textContent || '').trim()
        );
        expect(accessibleName.length).toBeGreaterThan(0);
        expect((await target.getAttribute('aria-label')) || '').not.toBe('');

        await button.click();
        await expect(button).toHaveAttribute('aria-expanded', 'true');
        await expect(target).toBeVisible();

        await page.keyboard.press('Escape');
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await expect(target).toBeHidden();
        await expect(button).toBeFocused();
      });
    }

    test('every visible interactive control in the bar has an accessible name', async ({
      authenticatedPage: page,
    }) => {
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 800 });
        await gotoShellPage(page, '/favorites');
        const unnamed = await page.evaluate(() => {
          const out = [];
          for (const el of document.querySelectorAll(
            'header[role="banner"] a[href], header[role="banner"] button'
          )) {
            if (!el.checkVisibility()) continue;
            const name = (el.getAttribute('aria-label') || el.textContent || '').trim();
            if (!name) out.push(el.id || el.outerHTML.slice(0, 80));
          }
          return out;
        });
        expect(unnamed, `unnamed controls at ${width}px`).toEqual([]);
      }
    });
  });

  test.describe('@regression-a11y Dark theme contrast (FR-033)', () => {
    test.beforeEach(async ({ authenticatedPage: page }) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.setViewportSize({ width: 1280, height: 800 });
    });

    async function expectDarkTheme(page) {
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    }

    test('/favorites: the Primary underline holds 3:1 on the header and the text 4.5:1', async ({
      authenticatedPage: page,
    }) => {
      await gotoShellPage(page, '/favorites');
      await expectDarkTheme(page);

      const current = await paintedColors(
        page.locator('header nav[aria-label="Primary"] [aria-current="page"]')
      );
      const sibling = await paintedColors(
        page.locator('header nav[aria-label="Primary"] a:not([aria-current="page"])').first()
      );
      expect(current.borderWidth).toBeGreaterThanOrEqual(2);
      expect(
        contrastRatio(current.border, current.surface),
        'underline on header'
      ).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(current.text, current.surface), 'current text').toBeGreaterThanOrEqual(
        4.5
      );
      expect(
        contrastRatio(sibling.text, sibling.surface),
        'other items text'
      ).toBeGreaterThanOrEqual(4.5);
    });

    test('a settings page: the Settings trigger underline holds 3:1 on the header', async ({
      authenticatedPage: page,
    }) => {
      await gotoShellPage(page, '/backup-management');
      await expectDarkTheme(page);

      const trigger = await paintedColors(page.locator('#settings-menu-btn'));
      expect(trigger.borderWidth).toBeGreaterThanOrEqual(2);
      expect(
        contrastRatio(trigger.border, trigger.surface),
        'underline on header'
      ).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(trigger.text, trigger.surface), 'trigger text').toBeGreaterThanOrEqual(
        4.5
      );
    });

    test('an admin page: the Admin sections tab underline holds 3:1 on the band, also on hover', async ({
      authenticatedPage: page,
    }) => {
      await gotoShellPage(page, '/admin/users');
      await expectDarkTheme(page);

      const tab = page.locator('header nav[aria-label="Admin sections"] [aria-current="page"]');
      const resting = await paintedColors(tab);
      // The band is a lighter surface than the header (gray-700 against gray-800), the harder case.
      expect(resting.borderWidth).toBeGreaterThanOrEqual(2);
      expect(
        contrastRatio(resting.border, resting.surface),
        'underline on band'
      ).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(resting.text, resting.surface), 'tab text').toBeGreaterThanOrEqual(4.5);

      await tab.hover();
      const hovered = await paintedColors(tab);
      expect(
        contrastRatio(hovered.border, hovered.surface),
        'underline on hovered tab'
      ).toBeGreaterThanOrEqual(3);
      expect(
        contrastRatio(hovered.text, hovered.surface),
        'hovered tab text'
      ).toBeGreaterThanOrEqual(4.5);

      const other = await paintedColors(
        page.locator('header nav[aria-label="Admin sections"] a:not([aria-current="page"])').first()
      );
      expect(contrastRatio(other.text, other.surface), 'other tab text').toBeGreaterThanOrEqual(
        4.5
      );
    });

    test('the current drawer row text holds 4.5:1 on its tint at 390 px', async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize({ width: 390, height: 800 });
      await gotoShellPage(page, '/favorites');
      await expectDarkTheme(page);
      await page.locator('#mobile-menu-toggle').click();
      const row = page.locator('#mobile-sidebar [aria-current="page"]');
      await expect(row).toBeVisible();
      const colors = await paintedColors(row);
      expect(contrastRatio(colors.text, colors.surface)).toBeGreaterThanOrEqual(4.5);
    });
  });

  test.describe('@regression-a11y axe, WCAG 2 A and AA (SC-006, FR-021, FR-028)', () => {
    for (const path of SHELL_PAGES) {
      test(`${path}: no violation in the bar with the Settings and Account menus open`, async ({
        authenticatedPage: page,
      }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await gotoShellPage(page, path);

        expect(await shellViolations(page), 'menus closed').toEqual([]);

        await page.locator('#settings-menu-btn').click();
        await expect(page.locator('#settings-menu')).toBeVisible();
        expect(await shellViolations(page), 'Settings menu open').toEqual([]);

        await page.keyboard.press('Escape');
        await page.locator('#account-menu-btn').click();
        await expect(page.locator('#account-menu')).toBeVisible();
        expect(await shellViolations(page), 'Account menu open').toEqual([]);
      });

      test(`${path}: no violation with the 390 px drawer open`, async ({
        authenticatedPage: page,
      }) => {
        await page.setViewportSize({ width: 390, height: 800 });
        await gotoShellPage(page, path);

        await page.locator('#mobile-menu-toggle').click();
        await expect(page.locator('#mobile-sidebar')).toBeVisible();
        expect(await shellViolations(page, { drawer: true })).toEqual([]);
      });
    }
  });
});
