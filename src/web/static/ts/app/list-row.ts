/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Rows of the library list (014-library-reading-pane).
 *
 * A row is an `<li>` holding the bulk checkbox and one link to the prompt's
 * address (a button for skills, which have none). The open row carries
 * `aria-current` and only one row is in the tab order at a time.
 *
 * Built with createElement/textContent only: titles, tags and search snippets
 * are user content and never parsed as HTML.
 */

import type { ItemResponse, PromptResponse, SkillSummary } from '@/types';
import type { SelectionState } from '@/types/library-selection';
import { getCurrentLanguage, t } from '@/utils/i18n';
import { attachSwipeReveal } from '@/gestures';
import { createTypeBadge } from '@/skills/skill-card';
import { isSkillItem } from '@/skills/skill-api';
import {
  buildPillStyleFilled,
  buildPillStyleOutline,
  getCategoryColorMap,
  getTagColorMap,
} from './colors';
import { selectedPromptIds, handleCheckboxChange } from './bulk-actions';
import { buildAddress, selectByPointer } from './library-selection';
import type { LibraryView } from './library-view';
import type { PromptId } from './types';

/** What the rows and the reading pane can ask the app to do with an item. */
export interface ItemActionHandlers {
  onEdit: (id: PromptId) => void;
  onDelete: (id: PromptId) => void;
  onToggleFavorite: (prompt: PromptResponse) => void;
  onCopyWithVersion: (id: PromptId, values: Map<string, string>) => void;
  /** Open a skill's detail view (011-skill-packages). Skills never use onEdit. */
  onOpenSkill: (id: number) => void;
}

let itemActionHandlers: ItemActionHandlers | null = null;

export function setItemActionHandlers(handlers: ItemActionHandlers): void {
  itemActionHandlers = handlers;
}

export function getItemActionHandlers(): ItemActionHandlers | null {
  return itemActionHandlers;
}

/** True from the `lg` breakpoint, where the list and the pane sit side by side. */
export function isWideLayout(): boolean {
  return window.matchMedia?.('(min-width: 1024px)').matches === true;
}

/**
 * What the viewer may do with an item. `permission` is absent in anonymous
 * mode, where everything is allowed (007-prompt-sharing).
 */
export function itemPermissions(item: ItemResponse): { canEdit: boolean; isOwner: boolean } {
  const { permission } = item;
  const unrestricted = permission === undefined || permission === null;
  return {
    canEdit: unrestricted || permission === 'owner' || permission === 'edit',
    isOwner: unrestricted || permission === 'owner',
  };
}

/** API timestamps without an offset (SQLite) are UTC. */
export function parseTimestamp(value: string | null | undefined): Date | null {
  if (!value) return null;
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`;
  const date = new Date(zoned);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "Today", else day and month, else day, month and year. */
export function formatRowDate(date: Date, now: Date = new Date()): string {
  if (date.toDateString() === now.toDateString()) return t('library.row.today');
  return new Intl.DateTimeFormat(getCurrentLanguage() || 'en', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(date);
}

const SNIPPET_MATCH_START = '[[MATCH]]';
const SNIPPET_MATCH_END = '[[/MATCH]]';
const FOCUS_OUTLINE =
  'focus:outline-none focus-visible:outline-3 focus-visible:outline-solid focus-visible:-outline-offset-3 focus-visible:outline-[#4a90e2]';
const ROW_CLASS =
  'prompt-item list-row flex touch-pan-y items-stretch border-b border-gray-100 bg-white hover:bg-gray-50 has-[[aria-current=true]]:bg-blue-50 has-[[aria-current=true]]:ring-1 has-[[aria-current=true]]:ring-inset has-[[aria-current=true]]:ring-blue-300 dark:border-gray-700/60 dark:bg-gray-800 dark:hover:bg-gray-700/40 dark:has-[[aria-current=true]]:bg-blue-900/40 dark:has-[[aria-current=true]]:ring-blue-500/60';
const LINK_CLASS = `row-link block min-h-11 min-w-0 flex-1 cursor-pointer py-3 pl-1 pr-4 text-left text-gray-900 no-underline hover:text-gray-900 hover:no-underline dark:text-gray-100 dark:hover:text-gray-100 lg:pl-3 ${FOCUS_OUTLINE}`;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Render a ranked-search snippet as text nodes plus <mark> elements
 * (008-full-text-search). The sentinels never reach the DOM.
 */
function appendSnippet(target: HTMLElement, snippet: string): void {
  let marked = false;
  for (const chunk of snippet.split(/(\[\[\/?MATCH\]\])/)) {
    if (chunk === SNIPPET_MATCH_START) {
      marked = true;
    } else if (chunk === SNIPPET_MATCH_END) {
      marked = false;
    } else if (chunk) {
      if (marked) target.appendChild(element('mark', '', chunk));
      else target.appendChild(document.createTextNode(chunk));
    }
  }
}

/** A category or tag pill, tinted with the colour the user gave it. */
export function createPill(
  kind: 'category' | 'tag',
  name: string,
  color: string | null | undefined
): HTMLSpanElement {
  const isCategory = kind === 'category';
  const pill = element(
    'span',
    isCategory
      ? 'rounded-full bg-gray-100 px-2 py-0.5 font-medium text-gray-700 dark:bg-gray-700 dark:text-gray-200'
      : 'rounded-full border border-gray-300 px-2 py-px text-gray-700 dark:border-gray-600 dark:text-gray-300',
    name
  );
  const mapped = color ?? (isCategory ? getCategoryColorMap() : getTagColorMap())[name];
  // buildPill* return a ` style="..."` attribute string; apply the value.
  const style = /style="([^"]*)"/.exec(
    isCategory ? buildPillStyleFilled(mapped) : buildPillStyleOutline(mapped)
  )?.[1];
  if (style) pill.setAttribute('style', style);
  if (isCategory) {
    pill.dataset.categoryPill = 'true';
    pill.dataset.categoryName = name;
  } else {
    pill.dataset.tagPill = 'true';
    pill.dataset.tagName = name;
  }
  return pill;
}

export function createVisibilityBadge(prompt: PromptResponse): HTMLSpanElement {
  const count = prompt.share_count ?? 0;
  const badge = element(
    'span',
    'visibility-badge inline-flex items-center gap-1 text-xs font-medium text-gray-700 dark:text-gray-200'
  );
  const icon = element(
    'span',
    '',
    prompt.legacy_public ? '🌐' : count || prompt.shared ? '👥' : '🔒'
  );
  icon.setAttribute('aria-hidden', 'true');
  const label = prompt.legacy_public
    ? t('sharing.legacy_public_badge')
    : count > 0
      ? t('sharing.shared_count', { count })
      : t(prompt.shared ? 'sharing.badge' : 'sharing.private');
  badge.append(icon, document.createTextNode(label));
  return badge;
}

function createStar(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'row-favorite h-4 w-4 shrink-0 fill-amber-500 text-amber-600');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('library.row.favorite'));
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute(
    'd',
    'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9 6.75 19.6l1-5.8L3.5 9.7l5.9-.9z'
  );
  svg.appendChild(path);
  return svg;
}

/** The two text lines of a row (plus the search snippet when there is one). */
function fillRowBody(body: HTMLElement, item: ItemResponse, titleId: string): void {
  const heading = element('span', 'flex items-center gap-2');
  const title = element('span', 'row-title truncate text-[0.9375rem] font-semibold', item.title);
  title.id = titleId;
  heading.appendChild(title);
  if (item.favorite) heading.appendChild(createStar());
  const date = parseTimestamp(item.updated_at ?? item.created_at);
  if (date) {
    const time = element(
      'time',
      'row-date ml-auto shrink-0 pl-1 text-xs text-gray-600 dark:text-gray-300',
      formatRowDate(date)
    );
    time.dateTime = date.toISOString();
    heading.appendChild(time);
  }
  body.appendChild(heading);

  const meta = element('span', 'row-meta mt-1 flex items-center gap-1.5 overflow-hidden text-xs');
  if (isSkillItem(item)) {
    const badge = createTypeBadge('skill');
    badge.classList.add('shrink-0');
    meta.appendChild(badge);
  }
  if (item.category) {
    const category = createPill('category', item.category, item.category_color);
    category.classList.add('min-w-0', 'truncate');
    meta.appendChild(category);
  }
  const tags = item.tags ?? [];
  for (const name of tags.slice(0, 3)) {
    const tag = createPill('tag', name, item.tag_colors?.[name]);
    tag.classList.add('min-w-0', 'truncate');
    meta.appendChild(tag);
  }
  if (tags.length > 3) {
    const more = element(
      'span',
      'row-more-tags shrink-0 font-medium text-gray-600 dark:text-gray-300'
    );
    const count = tags.length - 3;
    const visible = element('span', '', `+${count}`);
    visible.setAttribute('aria-hidden', 'true');
    more.append(visible, element('span', 'sr-only', t('library.row.moreTags', { count })));
    meta.appendChild(more);
  }
  if (meta.childElementCount > 0) body.appendChild(meta);

  if (!isSkillItem(item)) {
    const visibility = element('span', 'mt-1 flex flex-wrap items-center gap-x-2 text-xs');
    visibility.append(createVisibilityBadge(item));
    if (item.shared && item.owner_name) {
      visibility.append(
        element(
          'span',
          'break-all text-gray-600 dark:text-gray-300',
          t('library.pane.owner', { name: item.owner_name, interpolation: { escapeValue: false } })
        )
      );
    }
    body.append(visibility);
  }

  if (item.match_context) {
    const snippet = element(
      'span',
      'prompt-match-context mt-1 line-clamp-2 text-xs italic text-gray-600 dark:text-gray-300'
    );
    appendSnippet(snippet, item.match_context);
    body.appendChild(snippet);
  }
}

function createRowShell(item: ItemResponse): { row: HTMLLIElement; titleId: string } {
  const id = String(item.id);
  const numericId = Number(item.id);
  const titleId = `prompt-title-${id}`;
  const row = element('li', ROW_CLASS);
  row.dataset.id = id;
  row.dataset.itemType = isSkillItem(item) ? 'skill' : 'prompt';
  row.dataset.navLabel = item.title || '';
  if (selectedPromptIds.has(numericId)) row.classList.add('selected');

  // The label is the 44 px hit area of the checkbox below `lg`.
  const hitArea = element(
    'label',
    'row-check flex w-11 shrink-0 cursor-pointer items-center justify-center lg:w-auto lg:items-start lg:justify-start lg:pl-4 lg:pt-3'
  );
  const checkbox = element(
    'input',
    'prompt-checkbox size-6 rounded text-blue-500 focus:ring-2 focus:ring-blue-500'
  );
  checkbox.type = 'checkbox';
  checkbox.dataset.promptId = id;
  checkbox.setAttribute('aria-labelledby', titleId);
  checkbox.checked = selectedPromptIds.has(numericId);
  checkbox.addEventListener('change', () => handleCheckboxChange(numericId, checkbox.checked));
  hitArea.appendChild(checkbox);
  row.appendChild(hitArea);
  return { row, titleId };
}

/**
 * Swipe shortcuts for the pane's Move to Trash and Edit, below `lg` only and
 * gated like the menu entries they stand for. Rows are never reused, so the
 * listeners go away with the node.
 */
function attachRowSwipe(row: HTMLLIElement, prompt: PromptResponse): void {
  const { canEdit, isOwner } = itemPermissions(prompt);
  const id = String(prompt.id);
  attachSwipeReveal(row, {
    onSwipeLeft: () => {
      if (isOwner && !isWideLayout()) itemActionHandlers?.onDelete(id);
    },
    onSwipeRight: () => {
      if (canEdit && !isWideLayout()) itemActionHandlers?.onEdit(id);
    },
  });
}

/** Row of a skill: a button, since skills have no address of their own. */
export function createSkillRow(item: SkillSummary, isOpen: boolean): HTMLLIElement {
  const { row, titleId } = createRowShell(item);
  row.classList.add('skill-item');
  const open = element('button', LINK_CLASS);
  open.type = 'button';
  open.tabIndex = -1;
  if (isOpen) open.setAttribute('aria-current', 'true');
  fillRowBody(open, item, titleId);
  row.appendChild(open);
  return row;
}

export function createListRow(
  item: ItemResponse,
  view: LibraryView,
  isOpen: boolean
): HTMLLIElement {
  if (isSkillItem(item)) return createSkillRow(item, isOpen);

  const { row, titleId } = createRowShell(item);
  const link = element('a', LINK_CLASS);
  link.href = buildAddress(view, String(item.id));
  link.tabIndex = -1;
  link.draggable = false;
  if (isOpen) link.setAttribute('aria-current', 'true');
  fillRowBody(link, item, titleId);
  row.appendChild(link);
  attachRowSwipe(row, item);
  return row;
}

export function rowElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('.row-link'));
}

export function findRowLink(container: HTMLElement, id: string): HTMLElement | null {
  const row = Array.from(container.querySelectorAll<HTMLElement>('.prompt-item')).find(
    (item) => item.dataset.id === id
  );
  return row?.querySelector<HTMLElement>('.row-link') ?? null;
}

/**
 * Keep one row in the tab order: `preferred`, else the open row, else the one
 * already tabbable, else the first. The row's checkbox follows it.
 */
export function syncRowTabindex(container: HTMLElement, preferred?: HTMLElement | null): void {
  const links = rowElements(container);
  const current =
    preferred ??
    links.find((link) => link.getAttribute('aria-current') === 'true') ??
    links.find((link) => link.tabIndex === 0) ??
    links[0];
  for (const link of links) {
    const tabIndex = link === current ? 0 : -1;
    link.tabIndex = tabIndex;
    const checkbox = link.parentElement?.querySelector<HTMLInputElement>('.prompt-checkbox');
    if (checkbox) checkbox.tabIndex = tabIndex;
  }
}

/** Mark the row of the current selection, if it is in the loaded list (FR-005). */
export function markOpenRow(container: HTMLElement, selection: SelectionState): void {
  const type = selection.kind === 'skill-summary' ? 'skill' : 'prompt';
  let open: HTMLElement | null = null;
  for (const link of rowElements(container)) {
    const row = link.closest<HTMLElement>('.prompt-item');
    const isOpen =
      selection.ref !== null && row?.dataset.id === selection.ref && row.dataset.itemType === type;
    if (isOpen) {
      link.setAttribute('aria-current', 'true');
      open = link;
    } else {
      link.removeAttribute('aria-current');
    }
  }
  syncRowTabindex(container, open);
}

/**
 * Delegated click handler of the list. A plain click on a prompt selects it; a
 * modified click is left to the browser (open in a new tab). A skill row opens
 * the skill view without touching the selection.
 */
export function handleListClick(event: MouseEvent): void {
  const link = (event.target as Element | null)?.closest<HTMLElement>('.row-link');
  const row = link?.closest<HTMLElement>('.prompt-item');
  const id = row?.dataset.id;
  if (!link || !row || !id) return;

  if (row.dataset.itemType === 'skill') {
    // Safari does not focus a clicked button; the skill view returns focus here.
    link.focus();
    itemActionHandlers?.onOpenSkill(Number(id));
    return;
  }
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  const list = link.closest<HTMLElement>('#prompts-list');
  if (list) syncRowTabindex(list, link);
  selectByPointer(id);
}
