/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/** Land on the section named by the hash and move keyboard focus to its heading. */
export function focusSectionFromHash(hash: string): void {
  const id = hash.replace(/^#/, '');
  if (id !== 'categories' && id !== 'tags') return;
  const heading = document.getElementById(`organize-${id}-title`);
  heading?.scrollIntoView();
  heading?.focus();
}
