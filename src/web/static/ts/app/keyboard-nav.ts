/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { t } from '@/utils/i18n';
import { createTypeahead } from '@/utils/typeahead';
import { isWideLayout, rowElements, syncRowTabindex } from './list-row';
import { activateByEnter, selectByKeyboard, selectSkillByKeyboard } from './library-selection';

export const FILTER_LIST_IDS = [
  'categories-list',
  'tags-list',
  'categories-list-mobile',
  'tags-list-mobile',
] as const;

export function announceKeyboardNavigation(message: string): void {
  const announcer = document.getElementById('keyboard-navigation-announcer');
  if (!announcer) {
    return;
  }
  announcer.textContent = '';
  // Force text change so screen readers always announce the update.
  requestAnimationFrame(() => {
    announcer.textContent = message;
  });
}

export function isTextEditingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) {
    return false;
  }
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) {
    return true;
  }
  if (el.tagName !== 'INPUT') {
    return false;
  }
  const input = el as HTMLInputElement;
  const type = (input.type || 'text').toLowerCase();
  return (
    type === 'text' ||
    type === 'search' ||
    type === 'email' ||
    type === 'url' ||
    type === 'tel' ||
    type === 'password' ||
    type === 'number'
  );
}

const wiredLists = new WeakSet<HTMLElement>();

/** Move to a row: focus it, and from `lg` let the pane follow (FR-023). */
function moveToRow(container: HTMLElement, link: HTMLElement): void {
  syncRowTabindex(container, link);
  link.focus();
  const row = link.closest<HTMLElement>('.prompt-item');
  const id = row?.dataset.id;
  // Below `lg` the pane is full screen: only Enter or a tap opens it.
  if (!id || !isWideLayout()) return;
  if (row.dataset.itemType === 'skill') selectSkillByKeyboard(id);
  else selectByKeyboard(id);
}

/** Up/Down/Home/End and Enter on a row link. Returns true when handled. */
function handleRowKey(container: HTMLElement, event: KeyboardEvent): boolean {
  const link = (event.target as HTMLElement | null)?.closest<HTMLElement>('.row-link');
  if (!link) return false;
  const links = rowElements(container);
  const index = links.indexOf(link);
  const last = links.length - 1;

  if (event.key === 'Enter') {
    const row = link.closest<HTMLElement>('.prompt-item');
    // A skill row is a button: Enter clicks it and opens the skill view.
    if (!row?.dataset.id || row.dataset.itemType === 'skill') return true;
    event.preventDefault();
    syncRowTabindex(container, link);
    activateByEnter(row.dataset.id);
    return true;
  }

  const moves: Record<string, number> = {
    ArrowDown: Math.min(index + 1, last),
    ArrowUp: Math.max(index - 1, 0),
    Home: 0,
    End: last,
  };
  const target = moves[event.key];
  if (target === undefined) return false;
  event.preventDefault();
  const next = links[target];
  if (next && target !== index) moveToRow(container, next);
  return true;
}

/** Focus the next row whose title starts with `query`, after `from`. */
function focusMatchingRow(
  container: HTMLElement,
  from: HTMLElement | null,
  query: string
): boolean {
  const items = Array.from(container.querySelectorAll<HTMLElement>('.prompt-item'));
  const current = from?.closest<HTMLElement>('.prompt-item');
  const currentIndex = current ? items.indexOf(current) : -1;

  for (let offset = 1; offset <= items.length; offset++) {
    const candidate = items[(currentIndex + offset + items.length) % items.length];
    const label = (candidate?.dataset.navLabel || '').trim();
    if (!candidate || !label.toLocaleLowerCase().startsWith(query)) continue;

    const link = candidate.querySelector<HTMLElement>('.row-link');
    if (!link) return false;
    syncRowTabindex(container, link);
    link.focus();
    announceKeyboardNavigation(t('accessibility.navigateTo', { item: label }));
    return true;
  }
  return false;
}

export function initializePromptsListKeyboardNavigation(container: HTMLElement): void {
  if (wiredLists.has(container)) {
    return;
  }
  wiredLists.add(container);

  const typeahead = createTypeahead();

  container.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (isTextEditingTarget(event.target)) {
      return;
    }
    if ((event as KeyboardEvent).isComposing || event.key === 'Process') {
      return;
    }
    if (handleRowKey(container, event)) {
      return;
    }
    if (event.key.length !== 1) {
      return;
    }

    const query = typeahead.pushKey(event.key);
    if (query && focusMatchingRow(container, event.target as HTMLElement | null, query)) {
      event.preventDefault();
    }
  });

  container.addEventListener('compositionend', (event) => {
    const composed = (event as CompositionEvent).data ?? '';
    const query = typeahead.pushText(composed);
    if (query) {
      focusMatchingRow(container, document.activeElement as HTMLElement | null, query);
    }
  });

  // The last focused row stays the one in the tab order.
  container.addEventListener('focusin', (event) => {
    const link = (event.target as HTMLElement | null)?.closest<HTMLElement>('.row-link');
    if (link) syncRowTabindex(container, link);
  });
}

export function getListItems(list: HTMLElement): HTMLLIElement[] {
  return Array.from(list.querySelectorAll<HTMLLIElement>('li'));
}

export function syncRovingTabindexForList(list: HTMLElement | null): void {
  if (!list) return;

  const items = getListItems(list);
  if (items.length === 0) return;

  const activeItem = list.querySelector<HTMLLIElement>('li.active');
  const tabbableItem = activeItem ?? items[0];

  items.forEach((item) => {
    // Use role="option" for listbox items (set in HTML)
    // Update aria-selected based on active state
    const isActive = item === activeItem || item === tabbableItem;
    item.setAttribute('aria-selected', isActive ? 'true' : 'false');
    item.tabIndex = item === tabbableItem ? 0 : -1;
  });
}

export function syncFilterListsRovingTabindex(): void {
  FILTER_LIST_IDS.forEach((id) => {
    syncRovingTabindexForList(document.getElementById(id));
  });
}

function findNextItemByCharacter(
  items: HTMLLIElement[],
  currentIndex: number,
  key: string
): HTMLLIElement | null {
  const normalizedKey = key.trim().toLocaleLowerCase();
  if (!normalizedKey) {
    return null;
  }

  for (let offset = 1; offset <= items.length; offset += 1) {
    const index = (currentIndex + offset) % items.length;
    const candidate = items[index];
    if (!candidate) {
      continue;
    }
    const text = candidate?.textContent?.trim().toLocaleLowerCase() ?? '';
    if (text.startsWith(normalizedKey)) {
      return candidate;
    }
  }

  return null;
}

function setupFilterListKeyboardNavigation(list: HTMLElement): void {
  const typeahead = createTypeahead();

  list.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const item = target?.closest('li');
    if (!item || !list.contains(item)) {
      return;
    }
    syncRovingTabindexForList(list);
    item.tabIndex = 0;
    item.focus();
  });

  list.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).isComposing || event.key === 'Process') {
      return;
    }
    const target = event.target as HTMLElement | null;
    const currentItem = target?.closest('li');
    if (!currentItem || !list.contains(currentItem)) {
      return;
    }

    const items = getListItems(list);
    if (items.length === 0) {
      return;
    }

    const currentIndex = items.indexOf(currentItem);
    if (currentIndex < 0) {
      return;
    }

    const focusItem = (item: HTMLLIElement): void => {
      items.forEach((listItem) => {
        listItem.tabIndex = listItem === item ? 0 : -1;
      });
      item.focus();
    };

    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight': {
        event.preventDefault();
        const nextItem = items[(currentIndex + 1) % items.length];
        if (nextItem) focusItem(nextItem);
        return;
      }
      case 'ArrowUp':
      case 'ArrowLeft': {
        event.preventDefault();
        const previousItem = items[(currentIndex - 1 + items.length) % items.length];
        if (previousItem) focusItem(previousItem);
        return;
      }
      case 'Home': {
        event.preventDefault();
        const firstItem = items[0];
        if (firstItem) focusItem(firstItem);
        return;
      }
      case 'End': {
        event.preventDefault();
        const lastItem = items[items.length - 1];
        if (lastItem) focusItem(lastItem);
        return;
      }
      case 'Enter':
      case ' ': {
        event.preventDefault();
        currentItem.click();
        return;
      }
      default:
        break;
    }

    const isCharacterNavigation =
      event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey;
    if (!isCharacterNavigation) {
      return;
    }

    const query = typeahead.pushKey(event.key);
    const matchedItem = findNextItemByCharacter(items, currentIndex, query);
    if (!matchedItem) {
      return;
    }

    event.preventDefault();
    focusItem(matchedItem);
    const matchedText = matchedItem.textContent?.trim() ?? '';
    announceKeyboardNavigation(t('accessibility.navigateTo', { item: matchedText }));
  });

  list.addEventListener('compositionend', (event) => {
    const composed = (event as CompositionEvent).data ?? '';
    const target = event.target as HTMLElement | null;
    const currentItem = target?.closest('li');
    if (!currentItem || !list.contains(currentItem)) {
      return;
    }
    const items = getListItems(list);
    if (items.length === 0) {
      return;
    }
    const currentIndex = items.indexOf(currentItem);
    if (currentIndex < 0) {
      return;
    }

    const query = typeahead.pushText(composed);
    const matchedItem = findNextItemByCharacter(items, currentIndex, query);
    if (!matchedItem) {
      return;
    }

    items.forEach((listItem) => {
      listItem.tabIndex = listItem === matchedItem ? 0 : -1;
    });
    matchedItem.focus();
    const matchedText = matchedItem.textContent?.trim() ?? '';
    announceKeyboardNavigation(t('accessibility.navigateTo', { item: matchedText }));
  });
}

export function initializeFilterListKeyboardNavigation(): void {
  FILTER_LIST_IDS.forEach((id) => {
    const list = document.getElementById(id);
    if (list) {
      setupFilterListKeyboardNavigation(list);
    }
  });
  syncFilterListsRovingTabindex();
}

export function syncVersionListRovingTabindex(versionList: HTMLElement): void {
  const items = Array.from(versionList.querySelectorAll<HTMLElement>('.version-item'));
  if (items.length === 0) {
    return;
  }

  const selectedItem = versionList.querySelector<HTMLElement>('.version-item[aria-pressed=true]');
  const tabbableItem = selectedItem ?? items[0];

  items.forEach((item) => {
    item.tabIndex = item === tabbableItem ? 0 : -1;
  });
}

function findNextVersionItemByCharacter(
  items: HTMLElement[],
  currentIndex: number,
  key: string
): HTMLElement | null {
  const normalizedKey = key.trim().toLocaleLowerCase();
  if (!normalizedKey) {
    return null;
  }

  for (let offset = 1; offset <= items.length; offset++) {
    const index = (currentIndex + offset) % items.length;
    const candidate = items[index];
    if (!candidate) {
      continue;
    }
    const text = (candidate.dataset.navLabel ?? '').trim().toLocaleLowerCase();
    if (text.startsWith(normalizedKey)) {
      return candidate;
    }
  }

  return null;
}

export function initializeVersionListKeyboardNavigation(versionList: HTMLElement): void {
  const typeahead = createTypeahead();

  versionList.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).isComposing || event.key === 'Process') {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (!target || !target.classList.contains('version-item')) {
      return;
    }

    const items = Array.from(versionList.querySelectorAll<HTMLElement>('.version-item'));
    if (items.length === 0) {
      return;
    }

    const currentIndex = items.indexOf(target);
    if (currentIndex < 0) {
      return;
    }

    const focusItem = (item: HTMLElement): void => {
      items.forEach((listItem) => {
        listItem.tabIndex = listItem === item ? 0 : -1;
      });
      item.focus();
    };

    switch (event.key) {
      case 'ArrowDown': {
        event.preventDefault();
        const nextItem = items[(currentIndex + 1) % items.length];
        if (nextItem) focusItem(nextItem);
        return;
      }
      case 'ArrowUp': {
        event.preventDefault();
        const previousItem = items[(currentIndex - 1 + items.length) % items.length];
        if (previousItem) focusItem(previousItem);
        return;
      }
      case 'Home': {
        event.preventDefault();
        const firstItem = items[0];
        if (firstItem) focusItem(firstItem);
        return;
      }
      case 'End': {
        event.preventDefault();
        const lastItem = items[items.length - 1];
        if (lastItem) focusItem(lastItem);
        return;
      }
      default:
        break;
    }

    const isCharacterNavigation =
      event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey;
    if (!isCharacterNavigation) {
      return;
    }

    const query = typeahead.pushKey(event.key);
    const matchedItem = findNextVersionItemByCharacter(items, currentIndex, query);
    if (!matchedItem) {
      return;
    }

    event.preventDefault();
    focusItem(matchedItem);
    const matchedText = matchedItem.dataset.navLabel ?? matchedItem.textContent?.trim() ?? '';
    announceKeyboardNavigation(t('accessibility.navigateTo', { item: matchedText }));
  });

  versionList.addEventListener('compositionend', (event) => {
    const composed = (event as CompositionEvent).data ?? '';
    const active = document.activeElement as HTMLElement | null;
    const currentItem = active?.closest?.('.version-item') as HTMLElement | null;
    if (!currentItem || !versionList.contains(currentItem)) {
      return;
    }

    const items = Array.from(versionList.querySelectorAll<HTMLElement>('.version-item'));
    if (items.length === 0) {
      return;
    }
    const currentIndex = items.indexOf(currentItem);
    if (currentIndex < 0) {
      return;
    }

    const query = typeahead.pushText(composed);
    const matchedItem = findNextVersionItemByCharacter(items, currentIndex, query);
    if (!matchedItem) {
      return;
    }

    items.forEach((listItem) => {
      listItem.tabIndex = listItem === matchedItem ? 0 : -1;
    });
    matchedItem.focus();
    const matchedText = matchedItem.dataset.navLabel ?? matchedItem.textContent?.trim() ?? '';
    announceKeyboardNavigation(t('accessibility.navigateTo', { item: matchedText }));
  });
}
