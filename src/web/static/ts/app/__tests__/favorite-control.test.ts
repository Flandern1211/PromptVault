/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => key), language: 'en' } }));

import { createFavoriteControl, setFavoriteEverywhere } from '../favorite-control';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('favorite control labels', () => {
  it('keeps each surface label when another star for the item updates', () => {
    const row = createFavoriteControl(
      '1',
      false,
      vi.fn(async () => null),
      (favorite) => `row:${String(favorite)}`
    );
    const pane = createFavoriteControl(
      '1',
      false,
      vi.fn(async () => null),
      (favorite) => `pane:${String(favorite)}`
    );
    document.body.append(row, pane);

    setFavoriteEverywhere('1', true);

    expect(row.getAttribute('aria-label')).toBe('row:true');
    expect(pane.getAttribute('aria-label')).toBe('pane:true');
    expect(row.getAttribute('aria-pressed')).toBe('true');
    expect(pane.getAttribute('aria-pressed')).toBe('true');
  });
});
