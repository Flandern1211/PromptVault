/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { describe, expect, it } from 'vitest';
import { mergeSources, normalizeHex } from '../organizer';

describe('mergeSources', () => {
  it('keeps every selected id except the target', () => {
    expect(mergeSources([1, 2, 3], 2)).toEqual([1, 3]);
  });

  it('returns the selection unchanged when the target is outside it', () => {
    expect(mergeSources([4], 9)).toEqual([4]);
  });

  it('is empty when only the target is selected', () => {
    expect(mergeSources([5], 5)).toEqual([]);
  });
});

describe('normalizeHex', () => {
  it('upper-cases valid hex values and adds the hash', () => {
    expect(normalizeHex('3b82f6')).toBe('#3B82F6');
    expect(normalizeHex('#abcdef')).toBe('#ABCDEF');
  });

  it('falls back to grey for tokens and empty values', () => {
    expect(normalizeHex('blue-500')).toBe('#6B7280');
    expect(normalizeHex(null)).toBe('#6B7280');
  });
});
