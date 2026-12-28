/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: {
    t: vi.fn((key: string, options?: Record<string, string | number>) => {
      if (!options) return key;
      const value = 'version' in options ? options.version : options['number'];
      return value === undefined ? key : `${key}:${String(value)}`;
    }),
    language: 'en',
  },
}));

import { createVersionBadge, formatSkillVersionLabel } from '../skill-card';

describe('createVersionBadge', () => {
  it('renders the v1.2 label for the third version', () => {
    const badge = createVersionBadge(3);
    expect(badge.textContent).toBe('skills.versions.label:1.2');
    expect(badge.dataset.itemType).toBe('skill-version');
  });

  it('renders v1 for the first version', () => {
    expect(createVersionBadge(1).textContent).toBe('skills.versions.label:1');
  });

  it('says unversioned when there is no history yet', () => {
    expect(createVersionBadge().textContent).toBe('skills.versions.unversioned');
    expect(createVersionBadge(null).textContent).toBe('skills.versions.unversioned');
  });
});

describe('formatSkillVersionLabel', () => {
  it('maps version numbers to v1/v1.1/v1.2 labels', () => {
    expect(formatSkillVersionLabel(1)).toBe('skills.versions.label:1');
    expect(formatSkillVersionLabel(2)).toBe('skills.versions.label:1.1');
    expect(formatSkillVersionLabel(3)).toBe('skills.versions.label:1.2');
    expect(formatSkillVersionLabel(11)).toBe('skills.versions.label:1.10');
  });
});
