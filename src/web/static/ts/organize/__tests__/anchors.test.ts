/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { focusSectionFromHash } from '../anchors';

describe('focusSectionFromHash', () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<h2 id="organize-categories-title" tabindex="-1"></h2><h2 id="organize-tags-title" tabindex="-1"></h2>';
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('focuses the heading of the named section', () => {
    focusSectionFromHash('#tags');
    expect(document.activeElement?.id).toBe('organize-tags-title');
  });

  it('ignores other hashes', () => {
    focusSectionFromHash('#other');
    expect(document.activeElement).toBe(document.body);
  });
});
