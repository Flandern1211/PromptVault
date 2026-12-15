/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { describe, expect, it } from 'vitest';
import { parseTagNames } from '../health';

describe('parseTagNames', () => {
  it('splits on commas and trims blanks', () => {
    expect(parseTagNames(' a, b ,,c ')).toEqual(['a', 'b', 'c']);
  });

  it('drops case-insensitive repeats and keeps the first spelling', () => {
    expect(parseTagNames('Draft, draft, DRAFT, final')).toEqual(['Draft', 'final']);
  });

  it('returns an empty list for blank input', () => {
    expect(parseTagNames('  ,  ')).toEqual([]);
  });
});
