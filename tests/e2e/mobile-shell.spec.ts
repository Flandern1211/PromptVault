// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect, type Page } from '@playwright/test';
import { test } from './fixtures/auth';
import { SHELL_PAGES } from './helpers/sign-in';

/**
 * The app shell on a phone (spec 012, US5): the same navigation as the desktop
 * bar, reached through one compact bar and one drawer (FR-023, FR-028, FR-031,
 * FR-032, SC-007).
 *
 * The shared admin session makes the Admin
 * entries and the Admin sections band are part of the comparison.
 */

const MIN_TOUCH_TARGET = 44;

test.use({ viewport: { width: 390, height: 844 } });

async function openPage(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'networkidle' });
  await expect(page.locator('header[role="banner"]')).toBeVisible();
}

async function hasHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    return root.scrollWidth > root.clientWidth;
  });
}

async function openDrawer(page: Page): Promise<void> {
  await page.locator('#mobile-menu-toggle').click();
  await expect(page.locator('#mobile-sidebar')).toBeVisible();
  await expect(page.locator('#mobile-sidebar')).not.toHaveAttribute('inert', '');
}

/** Link destinations in document order, without repeats and without in-page anchors. */
async function hrefsOf(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const seen = new Set<string>();
    document.querySelectorAll<HTMLAnchorElement>(sel).forEach((a) => {
      const href = a.getAttribute('href');
      if (href && !href.startsWith('#')) seen.add(href);
    });
    return [...seen];
  }, selector);
}

test.describe('Compact bar (below 768 px)', () => {
  for (const path of SHELL_PAGES) {
    test(`no horizontal overflow on ${path}`, async ({ page }) => {
      await openPage(page, path);
      expect(await hasHorizontalOverflow(page)).toBe(false);
    });
  }

  test('shows the logo, search, New and the menu button, and hides the desktop menus', async ({
    page,
  }) => {
    await openPage(page, '/');

    await expect(page.locator('header a[aria-label="PromptVault home"]')).toBeVisible();
    await expect(page.locator('[data-shell-brand-name]')).toBeHidden();
    await expect(page.locator('#mobile-search-toggle')).toBeVisible();
    await expect(page.locator('#new-menu-btn')).toBeVisible();
    await expect(page.locator('#mobile-menu-toggle')).toBeVisible();

    await expect(page.locator('nav[aria-label="Primary"]')).toBeHidden();
    await expect(page.locator('#settings-menu-btn')).toBeHidden();
    await expect(page.locator('#account-menu-btn')).toBeHidden();
  });

  test('pages without a library view keep New and the menu button but no search toggle', async ({
    page,
  }) => {
    await openPage(page, '/manage-tags');

    await expect(page.locator('#mobile-search-toggle')).toHaveCount(0);
    await expect(page.locator('#new-menu-btn')).toBeVisible();
    await expect(page.locator('#mobile-menu-toggle')).toBeVisible();
  });
});

test.describe('Drawer content', () => {
  for (const path of SHELL_PAGES) {
    test(`lists the same destinations as the desktop bar on ${path}`, async ({ page }) => {
      await openPage(page, path);

      // The desktop menus stay in the DOM below 768 px (hidden), so their links can be read directly.
      const desktop = await hrefsOf(
        page,
        'header nav[aria-label="Primary"] a, header #settings-menu a, header #account-menu a, header nav[aria-label="Admin sections"] a'
      );
      const drawer = await hrefsOf(page, '#mobile-sidebar a');

      expect(drawer.length).toBeGreaterThan(5);
      expect([...drawer].sort()).toEqual([...desktop].sort());
    });
  }

  test('keeps the desktop order and groups: views, then Settings, then Account', async ({
    page,
  }) => {
    await openPage(page, '/');
    await openDrawer(page);

    const drawer = page.locator('#mobile-sidebar');
    const hrefs = await hrefsOf(page, '#mobile-sidebar a');
    expect(hrefs.slice(0, 4)).toEqual(['/', '/favorites', '/shared', '/skills']);
    expect(hrefs.slice(4, 10)).toEqual([
      '/manage-categories',
      '/manage-tags',
      '/?open=trash',
      '/import-export',
      '/backup-management',
      '/auth/profile',
    ]);

    await expect(drawer.getByText('Settings', { exact: true })).toBeVisible();
    await expect(drawer.getByText('Organize', { exact: true })).toBeVisible();
    await expect(drawer.getByRole('group', { name: 'Language' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Log out' })).toBeVisible();
    await expect(drawer.getByRole('link', { name: /Documentation/ })).toBeVisible();
  });

  test('marks the current page in the drawer', async ({ page }) => {
    await openPage(page, '/manage-tags');
    await openDrawer(page);

    const current = page.locator('#mobile-sidebar [aria-current="page"]');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveAttribute('href', '/manage-tags');
  });

  test('on admin pages the drawer also lists the Admin sections', async ({ page }) => {
    await openPage(page, '/admin/sessions');
    await openDrawer(page);

    const drawer = page.locator('#mobile-sidebar');
    await expect(drawer.getByRole('link', { name: 'Users' })).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Sessions' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  });

  test('every row is at least 44 px tall', async ({ page }) => {
    for (const path of ['/', '/admin/users']) {
      await openPage(page, path);
      await openDrawer(page);

      const rows = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll<HTMLElement>('#mobile-sidebar a, #mobile-sidebar button')
        ).map((el) => ({
          name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30),
          height: el.getBoundingClientRect().height,
        }))
      );
      expect(rows.length).toBeGreaterThan(10);
      for (const row of rows) {
        expect(row.height, `${path}: ${row.name}`).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
      }
    }
  });

  test('Documentation opens in a new tab with noopener', async ({ page }) => {
    await openPage(page, '/');
    await openDrawer(page);

    const docs = page.locator('#mobile-sidebar [data-docs-portal-link]');
    await expect(docs).toHaveAttribute('target', '_blank');
    await expect(docs).toHaveAttribute('rel', /noopener/);
  });
});

test.describe('Drawer keyboard, focus and scroll lock', () => {
  const trigger = (page: Page) => page.locator('#mobile-menu-toggle');

  test('opening moves focus into the drawer and locks page scroll', async ({ page }) => {
    await openPage(page, '/');
    await openDrawer(page);

    const focusInside = await page.evaluate(() =>
      document.getElementById('mobile-sidebar')?.contains(document.activeElement)
    );
    expect(focusInside).toBe(true);
    await expect(trigger(page)).toHaveAttribute('aria-expanded', 'true');

    const overflow = await page.evaluate(
      () =>
        getComputedStyle(document.body).overflow +
        getComputedStyle(document.documentElement).overflow
    );
    expect(overflow).toContain('hidden');

    await page.keyboard.press('Escape');
    await expect(page.locator('#mobile-sidebar')).toHaveAttribute('inert', '');
    const unlocked = await page.evaluate(() => getComputedStyle(document.body).overflow);
    expect(unlocked).not.toBe('hidden');
  });

  test('focus stays inside while open, forwards and backwards', async ({ page }) => {
    await openPage(page, '/');
    await openDrawer(page);

    const insideDrawer = (): Promise<boolean> =>
      page.evaluate(
        () => !!document.getElementById('mobile-sidebar')?.contains(document.activeElement)
      );

    for (let i = 0; i < 30; i += 1) {
      await page.keyboard.press('Tab');
      expect(await insideDrawer(), `Tab ${i + 1}`).toBe(true);
    }
    for (let i = 0; i < 30; i += 1) {
      await page.keyboard.press('Shift+Tab');
      expect(await insideDrawer(), `Shift+Tab ${i + 1}`).toBe(true);
    }
  });

  test('Tab reaches the final link and wraps in both directions', async ({ page }) => {
    await openPage(page, '/');
    await openDrawer(page);

    const logout = page.locator('#logout-btn-mobile');
    const docs = page.locator('#mobile-sidebar [data-docs-portal-link]');
    const close = page.locator('#sidebar-close');
    await logout.focus();
    await page.keyboard.press('Tab');
    await expect(docs).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(docs).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(logout).toBeFocused();
  });

  test('Escape closes the drawer and returns focus to the trigger', async ({ page }) => {
    await openPage(page, '/');
    await openDrawer(page);

    await page.keyboard.press('Escape');
    await expect(page.locator('#mobile-sidebar')).toHaveAttribute('inert', '');
    await expect(trigger(page)).toBeFocused();
    await expect(trigger(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('tapping outside closes the drawer and returns focus to the trigger', async ({ page }) => {
    await openPage(page, '/');
    await openDrawer(page);

    await page.locator('#sidebar-backdrop').click({ position: { x: 20, y: 400 } });
    await expect(page.locator('#mobile-sidebar')).toHaveAttribute('inert', '');
    await expect(trigger(page)).toBeFocused();
  });

  test('the close button closes the drawer and returns focus to the trigger', async ({ page }) => {
    await openPage(page, '/');
    await openDrawer(page);

    await page.locator('#sidebar-close').click();
    await expect(page.locator('#mobile-sidebar')).toHaveAttribute('inert', '');
    await expect(trigger(page)).toBeFocused();
  });

  test('closed drawer links are out of the tab order', async ({ page }) => {
    await openPage(page, '/');

    const reachable = await page.evaluate(() => {
      const drawer = document.getElementById('mobile-sidebar');
      return drawer ? drawer.matches(':not([inert])') : true;
    });
    expect(reachable).toBe(false);

    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(
        () => !!document.getElementById('mobile-sidebar')?.contains(document.activeElement)
      );
      expect(inside, `Tab ${i + 1}`).toBe(false);
    }
  });

  test('no transition on the drawer when the user prefers reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openPage(page, '/');

    const transition = await page.evaluate(() => {
      const style = getComputedStyle(document.getElementById('mobile-sidebar')!);
      return { property: style.transitionProperty, duration: style.transitionDuration };
    });
    expect(transition.property === 'none' || /^0s(, 0s)*$/.test(transition.duration)).toBe(true);
  });

  test('closes when the viewport grows to the desktop layout', async ({ page }) => {
    await openPage(page, '/');
    await openDrawer(page);

    await page.setViewportSize({ width: 900, height: 800 });
    await expect(page.locator('#mobile-sidebar')).toHaveAttribute('inert', '');
    await expect(page.locator('#mobile-sidebar')).toBeHidden();
    await expect(page.locator('nav[aria-label="Primary"]')).toBeVisible();
    const overflow = await page.evaluate(() => getComputedStyle(document.body).overflow);
    expect(overflow).not.toBe('hidden');
  });
});

test.describe('Reflow (FR-032)', () => {
  // 400 % zoom on a 1280 px wide window is a 320 CSS px wide viewport that is only 256 px tall.
  const VIEWPORTS = [
    { name: '320 px', width: 320, height: 640 },
    { name: '400 % zoom', width: 320, height: 256 },
  ] as const;

  for (const viewport of VIEWPORTS) {
    for (const path of SHELL_PAGES) {
      test(`no horizontal overflow at ${viewport.name} on ${path}`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await openPage(page, path);
        expect(await hasHorizontalOverflow(page)).toBe(false);
      });
    }

    test(`bar controls and the whole drawer stay reachable at ${viewport.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openPage(page, '/');

      for (const selector of ['#mobile-menu-toggle', '#new-menu-btn']) {
        const box = await page.locator(selector).boundingBox();
        expect(box, selector).not.toBeNull();
        expect(box!.x, selector).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width, selector).toBeLessThanOrEqual(viewport.width);
      }

      await openDrawer(page);
      const lastLink = page.locator('#mobile-sidebar [data-docs-portal-link]');
      await lastLink.scrollIntoViewIfNeeded();
      const box = await lastLink.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
      expect(await hasHorizontalOverflow(page)).toBe(false);
    });
  }
});

test.describe('Filters panel (library views)', () => {
  test('exposes search, case sensitive, categories, tags and clear filters', async ({ page }) => {
    await openPage(page, '/');

    const toggle = page.locator('#filters-panel-toggle');
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    const panel = page.locator('#filters-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('textbox', { name: 'Search prompts' })).toBeVisible();
    await expect(panel.getByRole('checkbox', { name: 'Case Sensitive' })).toBeVisible();
    await expect(panel.getByRole('listbox', { name: /category/i })).toBeVisible();
    await expect(panel.getByRole('listbox', { name: /tag/i })).toBeVisible();

    // "Clear all filters" appears as soon as a category or tag filter is active.
    const category = page.locator('#categories-list-mobile li:not([data-category="all"])').first();
    await expect(category).toBeVisible();
    await category.click();
    const clearAll = page.locator('#clear-all-filters-btn-mobile');
    await expect(clearAll).toBeVisible();
    await expect(clearAll).toContainText('Clear');
    expect((await clearAll.boundingBox())!.height).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
  });

  test('the drawer no longer carries the search and filter controls', async ({ page }) => {
    await openPage(page, '/');
    await openDrawer(page);

    const drawer = page.locator('#mobile-sidebar');
    await expect(drawer.locator('input')).toHaveCount(0);
    await expect(drawer.getByRole('listbox')).toHaveCount(0);
  });
});

test.describe('Focus is never hidden behind a sticky or fixed bar', () => {
  const PAGES = ['/', '/skills', '/manage-categories', '/import-export', '/admin/users'];

  for (const path of PAGES) {
    test(`on ${path} every focused control is the top element at its position`, async ({
      page,
    }) => {
      await openPage(page, path);

      const covered: string[] = [];
      for (let i = 0; i < 60; i += 1) {
        await page.keyboard.press('Tab');
        // WebKit can apply its focus scroll after the key event returns. Measure
        // after rendering the resulting scroll, without moving focus ourselves.
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            )
        );
        const verdict = await page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null;
          if (!active || active === document.body) return null;
          const rect = active.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return null;
          const label = `${active.tagName.toLowerCase()}#${active.id || ''}.${String(active.className).slice(0, 40)}`;
          // Hit-test the middle of the visible part of the control.
          const x = Math.min(Math.max(rect.left + rect.width / 2, 0), window.innerWidth - 1);
          const y = Math.min(Math.max(rect.top + rect.height / 2, 0), window.innerHeight - 1);
          const top = document.elementFromPoint(x, y);
          const inView = rect.bottom > 0 && rect.top < window.innerHeight;
          const ok = !!top && (active === top || active.contains(top) || top.contains(active));
          return { label, ok, inView };
        });
        if (verdict && (!verdict.ok || !verdict.inView)) covered.push(verdict.label);
      }
      expect(covered).toEqual([]);
    });
  }
});

test.describe('Bar from 768 px up', () => {
  // The brand name and the Settings and Account labels hide below 1280 px (labels stay in the accessible name).
  const COMPACT_WIDTHS = [768, 900, 1023, 1024, 1180];
  const LOCALES = ['en', 'fr', 'es', 'de', 'zh-CN'];
  const PAGES = ['/', '/manage-tags', '/admin/users'];

  async function useLocale(page: Page, locale: string): Promise<void> {
    await page.addInitScript((lng) => {
      try {
        localStorage.setItem('i18nextLng', lng);
      } catch {
        // Storage unavailable: the page falls back to the browser language.
      }
    }, locale);
  }

  /** Nothing in the bar row is pushed past the right edge or clipped inside its own box. */
  async function barFits(page: Page, label: string): Promise<void> {
    const bar = await page.evaluate(() => {
      const header = document.querySelector('header[role="banner"]') as HTMLElement;
      const row = header.firstElementChild as HTMLElement;
      const rights = Array.from(row.children).map(
        (child) => (child as HTMLElement).getBoundingClientRect().right
      );
      return {
        rowOverflow: row.scrollWidth - row.clientWidth,
        maxRight: Math.max(...rights),
        edge: document.documentElement.clientWidth,
      };
    });
    expect(bar.rowOverflow, `${label} bar overflow`).toBeLessThanOrEqual(0);
    expect(bar.maxRight, `${label} bar right edge`).toBeLessThanOrEqual(bar.edge);
  }

  for (const locale of LOCALES) {
    for (const width of COMPACT_WIDTHS) {
      test(`${locale} at ${width} px: icons only for Settings and Account, no overflow`, async ({
        page,
      }) => {
        await useLocale(page, locale);
        await page.setViewportSize({ width, height: 800 });

        for (const path of PAGES) {
          await openPage(page, path);
          await expect(page.locator('html')).toHaveAttribute('lang', locale);
          expect(await hasHorizontalOverflow(page), `${path} document`).toBe(false);

          // The brand name is hidden; the labels of Settings and Account are visually hidden but remain the accessible name.
          await expect(page.locator('[data-shell-brand-name]')).toBeHidden();
          for (const id of ['#settings-menu-btn', '#account-menu-btn']) {
            const button = page.locator(id);
            await expect(button).toBeVisible();
            expect((await button.boundingBox())!.width, `${id} is icon-sized`).toBeLessThan(90);
            const label = await button.evaluate((el) => (el.textContent ?? '').trim());
            expect(label.length, `${id} keeps a text label`).toBeGreaterThan(0);
          }
          await barFits(page, path);
        }
      });
    }

    test(`${locale} at 1280 px: brand name and labels show, no overflow`, async ({ page }) => {
      await useLocale(page, locale);
      await page.setViewportSize({ width: 1280, height: 800 });

      for (const path of PAGES) {
        await openPage(page, path);
        await expect(page.locator('[data-shell-brand-name]')).toBeVisible();
        await expect(page.locator('#settings-menu-btn')).toBeVisible();
        expect((await page.locator('#settings-menu-btn').boundingBox())!.width).toBeGreaterThan(90);
        expect(await hasHorizontalOverflow(page), `${path} document`).toBe(false);
        await barFits(page, path);
      }
    });
  }

  test('interactions in zh-CN keep translated labels after the first render', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => {
      window.localStorage.setItem('i18nextLng', 'zh-CN');
      // Simulate a slow locale request so the English SSR labels would be paintable if the gate were missing.
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.includes('/static/locales/zh-CN.json')) {
          return new Promise((resolve, reject) => {
            window.setTimeout(() => originalFetch(input, init).then(resolve, reject), 400);
          });
        }
        return originalFetch(input, init);
      };
    });
    await page.goto('/');
    await expect(page.locator('html')).toHaveClass(/i18n-ready/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page.locator('#new-menu-btn')).toContainText('新建');

    const samples = await page.evaluate(() => {
      const result: Array<{ text: string; lang: string | null }> = [];
      const root = document.body;
      const collect = (): void => {
        result.push({ text: root.innerText, lang: document.documentElement.getAttribute('lang') });
      };
      collect();
      const observer = new MutationObserver(collect);
      observer.observe(root, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['aria-label', 'title'],
      });
      (document.getElementById('new-menu-btn') as HTMLButtonElement | null)?.click();
      (document.getElementById('theme-toggle') as HTMLButtonElement | null)?.click();
      window.setTimeout(() => observer.disconnect(), 250);
      (
        window as unknown as { __zhSamples?: Array<{ text: string; lang: string | null }> }
      ).__zhSamples = result;
      return result.length;
    });
    expect(samples).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    const observed = await page.evaluate(
      () =>
        (window as unknown as { __zhSamples?: Array<{ text: string; lang: string | null }> })
          .__zhSamples ?? []
    );
    expect(observed.length).toBeGreaterThan(0);
    for (const sample of observed) {
      expect(sample.lang).toBe('zh-CN');
      expect(sample.text).not.toMatch(/(Settings|Account|Library|Sign in)/);
    }
  });

  test('below 768 px the desktop bar is gone, from 768 px the drawer is gone', async ({ page }) => {
    await page.setViewportSize({ width: 767, height: 800 });
    await openPage(page, '/');
    await expect(page.locator('#mobile-menu-toggle')).toBeVisible();
    await expect(page.locator('nav[aria-label="Primary"]')).toBeHidden();

    await page.setViewportSize({ width: 768, height: 800 });
    await expect(page.locator('#mobile-menu-toggle')).toBeHidden();
    await expect(page.locator('#mobile-sidebar')).toBeHidden();
    await expect(page.locator('nav[aria-label="Primary"]')).toBeVisible();
  });
});
