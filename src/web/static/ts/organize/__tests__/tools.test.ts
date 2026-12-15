/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { describe, expect, it } from 'vitest';
import { toImportItems } from '../tools';

describe('toImportItems', () => {
  it('keeps sort_order for categories and drops nulls', () => {
    expect(
      toImportItems('category', {
        items: [
          { name: 'Work', description: null, color: '#112233', sort_order: 2, parent_tag_id: 9 },
        ],
      })
    ).toEqual([{ name: 'Work', description: undefined, color: '#112233', sort_order: 2 }]);
  });

  it('keeps parent_tag_id for tags', () => {
    expect(
      toImportItems('tag', { items: [{ name: 'draft', parent_tag_id: 4, sort_order: 1 }] })
    ).toEqual([{ name: 'draft', description: undefined, color: undefined, parent_tag_id: 4 }]);
  });

  it('accepts a file without items', () => {
    expect(toImportItems('tag', {})).toEqual([]);
  });
});
