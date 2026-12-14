/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * The "…" actions menu of the reading pane: toggle, arrow/Home/End/Escape
 * keyboard handling, and close on outside click or item pick.
 */

import { t } from '@/utils/i18n';

export interface PaneMenuItem {
  /** Stable class, used by tests and styles (`edit-btn`, `delete-btn`, …). */
  className: string;
  label: string;
  description?: string;
  danger?: boolean;
  onSelect: () => void;
}

const MENU_ID = 'pane-actions-menu';
const ITEM_SELECTOR = '[role="menuitem"]';
const ITEM_CLASS =
  'min-h-11 w-full rounded-md px-3 py-2 text-left text-sm font-medium text-ink hover:bg-raised focus:outline-none focus-visible:bg-raised focus-visible:outline-3 focus-visible:outline-solid focus-visible:-outline-offset-3 focus-visible:outline-[#4a90e2] dark:text-ink dark:hover:bg-canvas dark:focus-visible:bg-canvas lg:min-h-10';

let outsideListenerAttached = false;

function closeMenusOutside(event: Event): void {
  if ((event.target as Element | null)?.closest('.pane-menu')) return;
  document.querySelectorAll<HTMLElement>('.pane-menu-list:not(.hidden)').forEach((menu) => {
    menu.classList.add('hidden');
    menu.parentElement?.querySelector('.pane-menu-btn')?.setAttribute('aria-expanded', 'false');
  });
}

function menuItem(item: PaneMenuItem): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('role', 'menuitem');
  button.tabIndex = -1;
  button.className = `${item.className} ${ITEM_CLASS}`;
  if (item.danger) {
    button.classList.add(
      'mt-1.5',
      'border-t',
      'border-line',
      'dark:border-line-strong',
      'text-danger',
      'dark:text-danger'
    );
  }
  const label = document.createElement('span');
  label.textContent = item.label;
  button.appendChild(label);
  if (item.description) {
    const description = document.createElement('span');
    description.className = 'block text-xs font-normal text-ink-2 dark:text-ink';
    description.textContent = item.description;
    button.appendChild(description);
  }
  button.addEventListener('click', item.onSelect);
  return button;
}

export function createPaneMenu(items: PaneMenuItem[]): HTMLDivElement {
  if (!outsideListenerAttached) {
    outsideListenerAttached = true;
    document.addEventListener('click', closeMenusOutside);
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'pane-menu relative';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className =
    'pane-menu-btn flex h-11 w-11 items-center justify-center rounded-md bg-raised text-ink hover:bg-active focus:outline-none focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[#4a90e2] dark:bg-canvas dark:text-ink dark:hover:bg-canvas lg:h-10 lg:w-10';
  trigger.dataset.paneFocus = 'menu';
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', MENU_ID);
  trigger.setAttribute('aria-label', t('actions.moreActions'));
  trigger.title = t('actions.moreActions');
  const dots = document.createElement('span');
  dots.setAttribute('aria-hidden', 'true');
  dots.className = 'text-lg font-bold leading-none';
  dots.textContent = '⋯';
  trigger.appendChild(dots);

  const menu = document.createElement('div');
  menu.id = MENU_ID;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', t('actions.moreActions'));
  menu.className =
    'pane-menu-list absolute right-0 top-[calc(100%+4px)] z-20 hidden w-64 max-w-[calc(100vw-1rem)] border border-line bg-surface p-1.5 shadow-popover dark:border-line-strong';
  menu.append(...items.map(menuItem));

  const entries = (): HTMLElement[] =>
    Array.from(menu.querySelectorAll<HTMLElement>(ITEM_SELECTOR));
  const isOpen = (): boolean => !menu.classList.contains('hidden');
  const close = (restoreFocus: boolean): void => {
    if (!isOpen()) return;
    menu.classList.add('hidden');
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus();
  };
  const open = (focusIndex: number): void => {
    menu.classList.remove('hidden');
    trigger.setAttribute('aria-expanded', 'true');
    const list = entries();
    list[focusIndex < 0 ? list.length - 1 : focusIndex]?.focus();
  };

  trigger.addEventListener('click', () => (isOpen() ? close(false) : open(0)));
  trigger.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open(event.key === 'ArrowDown' ? 0 : -1);
    } else if (event.key === 'Escape' && isOpen()) {
      event.preventDefault();
      close(true);
    }
  });
  menu.addEventListener('keydown', (event) => {
    const list = entries();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const moves: Record<string, number> = {
      ArrowDown: (index + 1) % list.length,
      ArrowUp: (index - 1 + list.length) % list.length,
      Home: 0,
      End: list.length - 1,
    };
    const target = moves[event.key];
    if (event.key === 'Escape') {
      // preventDefault tells the pane that Escape was used up by the menu.
      event.preventDefault();
      close(true);
    } else if (target !== undefined) {
      event.preventDefault();
      list[target]?.focus();
    } else if (event.key === 'Tab') {
      close(false);
    }
  });
  // Capture phase: close and focus the trigger before the entry's own handler
  // runs, so a dialog it opens returns focus to the trigger.
  menu.addEventListener(
    'click',
    (event) => {
      if ((event.target as Element).closest(ITEM_SELECTOR)) close(true);
    },
    true
  );

  wrapper.append(trigger, menu);
  return wrapper;
}
