/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Sidebar shortcut to the Organize actions: the Edit button beside Categories
 * and Tags opens the same rename, recolour, merge and undo list as the
 * Organize page, in a dialog. The filter lists are rendered by the server, so
 * the page reloads when the dialog closes after a change.
 */

import { tUnsafe } from '@/utils/i18n';
import { createModal } from '@components';
import { mountOrganizer, type OrganizeKind } from '../organize/organizer';

function openOrganizeDialog(kind: OrganizeKind, trigger: HTMLElement): void {
  const content = document.createElement('div');
  const handle = mountOrganizer(content, kind);
  let finished = false;
  // The modal skips onClose when an action button closes it, so both paths share this.
  const finish = (): void => {
    if (finished) return;
    finished = true;
    modal.close();
    modal.element.remove();
    if (handle.changed) {
      window.location.reload();
      return;
    }
    trigger.focus();
  };
  const modal = createModal({
    title: tUnsafe(kind === 'tag' ? 'tags.listTitle' : 'categories.listTitle'),
    content,
    size: 'lg',
    actions: [
      {
        label: tUnsafe('organize.close'),
        variant: 'primary',
        onClick: finish,
      },
    ],
    onClose: finish,
  });
  document.body.appendChild(modal.element);
  modal.open();
}

export function initSidebarOrganize(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-organize-kind]').forEach((button) => {
    button.addEventListener('click', () => {
      const kind = button.dataset.organizeKind === 'tag' ? 'tag' : 'category';
      openOrganizeDialog(kind, button);
    });
  });
}
