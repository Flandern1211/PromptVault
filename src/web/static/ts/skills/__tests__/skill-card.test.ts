/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: {
    t: vi.fn((key: string, options?: Record<string, string | number>) =>
      options && 'number' in options ? `${key}:${String(options['number'])}` : key
    ),
    language: 'en',
  },
}));

import { createVersionBadge } from '../skill-card';

describe('createVersionBadge', () => {
  it('shows the current version number when available', () => {
    const badge = createVersionBadge(3);
    expect(badge.textContent).toBe('skills.versions.badge:3');
    expect(badge.dataset.itemType).toBe('skill-version');
  });

  it('still makes versioning visible before a number is loaded', () => {
    expect(createVersionBadge().textContent).toBe('skills.versions.versioned');
  });
});
