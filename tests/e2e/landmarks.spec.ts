import { expect } from '@playwright/test';
import { test } from './fixtures/auth';

test.describe('Landmark Regions & ARIA Labels Verification', () => {
  const testPages = [
    { url: '/', name: 'Home Page' },
    { url: '/organize', name: 'Organize' },
    { url: '/backup-management', name: 'Backup Management' },
    { url: '/import-export', name: 'Import/Export' },
    { url: '/auth/profile', name: 'Profile' },
    { url: '/admin/users', name: 'Admin Users Page' },
    { url: '/admin/sessions', name: 'Admin Sessions Page' },
  ];

  testPages.forEach(({ url, name }) => {
    test(`${name} has proper landmark regions`, async ({ page }) => {
      await page.goto(url, { waitUntil: 'networkidle' });

      // Test header landmark
      const header = page.locator('header[role="banner"]');
      await expect(header).toBeVisible({ timeout: 5000 });
      expect(await header.getAttribute('role')).toBe('banner');

      // Test main landmark
      const main = page.locator('main');
      await expect(main).toBeVisible({ timeout: 5000 });
      const mainId = await main.getAttribute('id');
      expect(mainId).toBe('main-content');
      expect(await main.getAttribute('role')).toBe('main');

      // Test footer landmark
      const footer = page.locator('footer[role="contentinfo"]');
      await expect(footer).toBeVisible({ timeout: 5000 });
      expect(await footer.getAttribute('role')).toBe('contentinfo');
    });

    test(`${name} has proper navigation aria-labels`, async ({ page }) => {
      await page.goto(url, { waitUntil: 'networkidle' });

      // Find all nav elements
      const navs = page.locator('nav[aria-label]');
      const count = await navs.count();

      const labels: string[] = [];
      for (let i = 0; i < count; i++) {
        const nav = navs.nth(i);
        const ariaLabel = await nav.getAttribute('aria-label');
        expect(ariaLabel).toBeTruthy();
        expect(ariaLabel?.length).toBeGreaterThan(0);
        labels.push(ariaLabel as string);
      }

      // Every nav landmark on a page has its own label (spec 012, FR-028).
      expect(new Set(labels).size).toBe(labels.length);

      // No bare nav without a label.
      expect(await page.locator('nav').count()).toBe(count);
    });
  });
});
