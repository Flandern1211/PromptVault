// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { expect } from '@playwright/test';
import { test } from './fixtures/auth';
import { createPrompt, pane } from './helpers/library';

for (const width of [390, 1440]) {
  test(`History timeline and inline comparison fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const title = `History layout ${width} ${Date.now()}`;
    const id = await createPrompt(page, title, 'First version.');
    const saved = await page.request.put(`/api/prompts/${id}`, {
      multipart: { title, prompt: 'Revised version.' },
    });
    expect(saved.ok()).toBeTruthy();
    await page.goto(`/prompts/${id}?tab=history`);

    const reading = pane(page);
    const timeline = reading.getByRole('region', { name: 'Version history', exact: true });
    const diff = reading.getByRole('region', { name: 'Snapshot changes', exact: true });
    await expect(diff.getByRole('heading', { name: 'Changes in version 2' })).toBeVisible();
    const timelineBox = (await timeline.boundingBox())!;
    const diffBox = (await diff.boundingBox())!;
    if (width === 390) {
      expect(diffBox.y).toBeGreaterThan(timelineBox.y + timelineBox.height);
      expect(diffBox.x + diffBox.width).toBeLessThanOrEqual(width);
    } else {
      expect(diffBox.x).toBeGreaterThan(timelineBox.x + timelineBox.width);
      expect(diffBox.y).toBeCloseTo(timelineBox.y);
    }

    await timeline.getByRole('button', { name: /^Version 1/ }).click();
    await diff.getByRole('button', { name: 'Restore this version', exact: true }).click();
    await expect(diff.getByRole('heading', { name: 'Restore version 1?' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: /history|version|restore|revert/i })).toHaveCount(
      0
    );
    await diff.getByRole('button', { name: 'Restore version 1', exact: true }).click();
    await expect(timeline.getByRole('button', { name: /^Version 3/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });
}
