/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/** What the viewer may do with a prompt or skill (007-prompt-sharing). */

interface PermissionedItem {
  permission?: 'owner' | 'edit' | 'read' | null;
}

/**
 * `permission` is absent in anonymous mode, where everything is allowed.
 * Favourites are the owner's alone; editing and the edit swipes also belong
 * to an editor the prompt was shared with. The rows and the reading pane use
 * this one rule, so they never disagree about a button.
 */
export function itemPermissions(item: PermissionedItem): {
  canEdit: boolean;
  isOwner: boolean;
} {
  const { permission } = item;
  const unrestricted = permission === undefined || permission === null;
  return {
    canEdit: unrestricted || permission === 'owner' || permission === 'edit',
    isOwner: unrestricted || permission === 'owner',
  };
}
