/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * The filters toolbar for 1024 to 1279 px (014-library-reading-pane, FR-043).
 *
 * The Filters panel's category and tag lists are moved into the toolbar at
 * that width and back outside it, so each control exists once: no duplicate
 * ids and no second input to keep in step. Search stays in the header at
 * every width (the sidebar has no search box).
 */

/** Matches the `lg:max-xl:` variant that shows the toolbar. */
export const TOOLBAR_QUERY = '(min-width: 1024px) and (max-width: 1279.98px)';

interface Movable {
  /** Id of the list (or of its first child) that moves, with or without a wrapper. */
  listId: string;
  /** Marks where the node lives outside the toolbar. */
  home: Comment;
  away: HTMLElement;
}

const FILTERS = ['category', 'tags'] as const;
const LIST_IDS: Record<(typeof FILTERS)[number], string[]> = {
  category: ['categories-list-mobile', 'categories-sidebar-empty-mobile'],
  tags: ['tags-list-mobile', 'tags-sidebar-empty-mobile'],
};

let movables: Movable[] = [];
let outsideListenerAttached = false;

function movable(node: HTMLElement | null, away: HTMLElement | null): Movable | null {
  if (!node || !away || !node.parentNode) return null;
  const home = document.createComment('filters-toolbar');
  node.parentNode.insertBefore(home, node);
  // Remember which list this is, so a wrapper added later moves with it.
  const listId = node.id || node.querySelector<HTMLElement>('[id]')?.id || '';
  return { listId, home, away };
}

function relocate(compact: boolean): void {
  for (const { listId, home, away } of movables) {
    // Re-read the list each time: it may have gained a scroll-fade wrapper.
    const node = document.getElementById(listId);
    const current = node?.closest<HTMLElement>('.scrollable-fade-wrapper') ?? node;
    if (!current) continue;
    if (compact) away.appendChild(current);
    else home.parentNode?.insertBefore(current, home);
  }
  if (!compact) closeAll();
}

function elements(name: string): { button: HTMLElement; panel: HTMLElement } | null {
  const button = document.getElementById(`toolbar-${name}-btn`);
  const panel = document.getElementById(`toolbar-${name}-panel`);
  return button && panel ? { button, panel } : null;
}

function setOpen(name: string, open: boolean): void {
  const found = elements(name);
  if (!found) return;
  found.panel.classList.toggle('hidden', !open);
  found.button.setAttribute('aria-expanded', String(open));
}

function closeAll(): void {
  FILTERS.forEach((name) => setOpen(name, false));
}

function closeOutside(event: Event): void {
  const target = event.target as Element | null;
  FILTERS.forEach((name) => {
    if (!target?.closest(`[data-toolbar-filter="${name}"]`)) setOpen(name, false);
  });
}

function wireDisclosure(name: (typeof FILTERS)[number]): void {
  const found = elements(name);
  if (!found) return;
  const { button, panel } = found;
  const isOpen = (): boolean => button.getAttribute('aria-expanded') === 'true';
  const closeAndReturn = (): void => {
    setOpen(name, false);
    button.focus();
  };

  button.addEventListener('click', () => {
    const open = !isOpen();
    closeAll();
    setOpen(name, open);
    // Safari does not focus a clicked button; Escape needs the focus here.
    button.focus();
  });
  button.parentElement?.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !isOpen()) return;
    event.preventDefault();
    closeAndReturn();
  });
  // The list applies the filter first; this listener runs as the click bubbles.
  panel.addEventListener('click', (event) => {
    if ((event.target as Element).closest('li')) closeAndReturn();
  });
}

/** Show on the buttons which filters are applied. */
export function syncFiltersToolbar(filters: { category: string; tag: string }): void {
  const active = { category: filters.category, tags: filters.tag };
  FILTERS.forEach((name) => {
    const button = elements(name)?.button;
    if (!button) return;
    const isActive = Boolean(active[name]) && active[name] !== 'all';
    button.dataset.active = String(isActive);
    const count = button.querySelector<HTMLElement>('[data-toolbar-count]');
    if (count) {
      count.textContent = isActive ? '· 1' : '';
      count.classList.toggle('hidden', !isActive);
    }
  });
}

/**
 * Call after the filter lists have been wrapped for scroll fades, so the
 * wrapper moves with its list.
 */
export function initFiltersToolbar(): void {
  movables = [];
  for (const name of FILTERS) {
    const panel = elements(name)?.panel ?? null;
    for (const id of LIST_IDS[name]) {
      const entry = movable(
        document.getElementById(id)?.closest<HTMLElement>('.scrollable-fade-wrapper') ??
          document.getElementById(id),
        panel
      );
      if (entry) movables.push(entry);
    }
  }

  FILTERS.forEach(wireDisclosure);
  if (!outsideListenerAttached) {
    outsideListenerAttached = true;
    document.addEventListener('click', closeOutside);
  }

  const media = window.matchMedia?.(TOOLBAR_QUERY);
  if (!media) return;
  media.addEventListener('change', () => relocate(media.matches));
  relocate(media.matches);
}
