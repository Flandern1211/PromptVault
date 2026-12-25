/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Rows of the library list (014-library-reading-pane).
 *
 * A row is an `<li>` holding the bulk checkbox, one link to the prompt's
 * address (a button for skills, which have none) and the inline actions.
 * Built with createElement/textContent only: titles, tags, previews and search
 * snippets are user content and never parsed as HTML.
 */

import type { ItemResponse, PromptItem, PromptResponse, SkillSummary } from '@/types';
import type { SelectionState } from '@/types/library-selection';
import { t } from '@/utils/i18n';
import { itemPermissions } from '@/items/permissions';
import { formatRowDateOrDash, itemTimestamp } from './dates';
import { attachSwipeReveal } from '@/gestures';
import { createTypeBadge, createVersionBadge } from '@/skills/skill-card';
import { isSkillItem } from '@/skills/skill-api';
import {
  buildPillStyleFilled,
  buildPillStyleOutline,
  getCategoryColorMap,
  getTagColorMap,
} from './colors';
import { selectedPromptIds, handleCheckboxChange } from './bulk-actions';
import { createFavoriteControl } from './favorite-control';
import { buildAddress, selectByPointer } from './library-selection';
import type { LibraryView } from './library-view';
import type { PromptId } from './types';

/** What the rows and the reading pane can ask the app to do with an item. */
export interface ItemActionHandlers {
  onEdit: (id: PromptId) => void;
  onDelete: (id: PromptId) => void;
  /** A skill toggles its own metadata; prompts use PUT /favorite. */
  onToggleFavorite: (item: ItemResponse) => Promise<unknown>;
  /** Toggle for kind. Resolve with the stored value, or null to leave the UI alone. */
  onFavoriteToggle: (
    kind: 'prompt' | 'skill',
    id: PromptId,
    next: boolean
  ) => Promise<boolean | null>;
  onShowHistory: (id: number, title: string) => void;
  onCopyWithVersion: (id: PromptId, values: Map<string, string>) => void;
  /**
   * Copy an item from its list row, resolving after the clipboard settles.
   * Skills copy their SKILL.md, not a prompt body.
   */
  onCopy: (id: PromptId, kind: 'prompt' | 'skill') => Promise<boolean>;
  /** Open the share modal for this prompt (owner/admin only, 007-prompt-sharing). */
  onShare: (prompt: PromptResponse) => void;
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

const SNIPPET_MATCH_START = '[[MATCH]]';
const SNIPPET_MATCH_END = '[[/MATCH]]';
const FOCUS_OUTLINE =
  'focus:outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-accent focus-visible:rounded-control';
// Rows sit flat on the canvas and lift onto the raised surface with the
// raised shadow on hover or keyboard focus (Linear row lift).
const ROW_CLASS =
  'prompt-item list-row group relative flex touch-pan-y items-center rounded-control border border-transparent transition-[background-color,border-color,box-shadow] duration-100 hover:border-line hover:bg-surface hover:shadow-raised focus-within:bg-surface focus-within:shadow-raised lg:group-data-[density=compact]:min-h-10';
// The open row is marked on the <li> (aria-current plus its own highlight),
// so a list without :has() still shows which prompt the pane is showing.
const OPEN_ROW_CLASS = ['bg-accent-soft!', 'border-accent/30!', 'shadow-none!'];
// Only browsers with :has() get the accent icon; the rest keep it muted.
const STATUS_CLASS = `status-icon grid h-4 w-4 shrink-0 place-items-center text-muted-ink transition-colors ${typeof CSS === 'undefined' || CSS.supports('selector(:has(*))') ? 'group-has-[[aria-current=true]]:text-accent' : ''}`;
const LINK_CLASS = `row-link flex min-h-14 w-full min-w-0 flex-1 items-center gap-3 rounded-control py-2 pl-2 pr-1 text-left text-ink no-underline hover:text-ink lg:pl-3 lg:group-data-[density=compact]:min-h-10 lg:group-data-[density=compact]:py-1 ${FOCUS_OUTLINE}`;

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

/** A row's star names the prompt it belongs to; the pane's does not. */
export function rowFavoriteLabel(title: string, favorite: boolean): string {
  return t(favorite ? 'library.row.removeFavorite' : 'library.row.addFavorite', { title });
}

export function icon(path: string, className: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.appendChild(shape);
  return svg;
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
      if (marked)
        target.appendChild(element('mark', 'rounded-sm bg-accent-soft text-inherit', chunk));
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
      ? 'inline-flex h-5 shrink-0 items-center rounded-[4px] bg-raised px-1.5 text-[11px] font-medium text-ink-2'
      : 'inline-flex h-5 shrink-0 items-center rounded-[4px] border border-line bg-surface px-1.5 text-[11px] text-ink-2',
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

export const STAR_PATH =
  'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9 6.75 19.6l1-5.8L3.5 9.7l5.9-.9z';
export const COPY_PATH =
  'M9 8h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3';
const DOC_PATH = 'M6 3.5h8L19 8v12.5H6zM14 3.5V8h5M9 12h7M9 15h7';

function actionButton(label: string, path: string, className: string): HTMLButtonElement {
  const button = element('button', `row-action ${className}`);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.title = label;
  button.appendChild(icon(path, 'h-3.5 w-3.5'));
  return button;
}

/** Any list item can be copied; only the owner can favourite an item. */
function createRowActions(item: ItemResponse): HTMLDivElement {
  const actions = element('div', 'row-actions flex shrink-0 items-center justify-end gap-0.5 pr-1');
  // Same rule and the same control as the pane's star: favourites belong to
  // the owner, so a shared/edit-only user has none. The star renders the
  // stored flag, its click stores the opposite, and the answer reaches every
  // star of the item.
  if (itemPermissions(item).isOwner) {
    const kind = isSkillItem(item) ? 'skill' : 'prompt';
    // A row's star names its prompt; the pane's label stays generic.
    const favorite = createFavoriteControl(
      String(item.id),
      Boolean(item.favorite),
      (next) =>
        itemActionHandlers?.onFavoriteToggle(kind, String(item.id), next) ?? Promise.resolve(null),
      (value) => rowFavoriteLabel(item.title, value)
    );
    favorite.classList.add('row-favorite');
    // A click on the star must not also select the row under it.
    favorite.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    actions.appendChild(favorite);
  }

  const isSkill = isSkillItem(item);
  const copy = actionButton(
    t(isSkill ? 'actions.copySkill' : 'actions.copyPrompt'),
    COPY_PATH,
    'copy-btn'
  );
  copy.dataset.id = String(item.id);
  // The icon swap is not read out; this label carries the result to screen
  // readers, and is what showCopyFeedback writes the message into.
  // The label is visible on hover and focus (the row grows a word next to the
  // icon) and always present for assistive tech; showCopyFeedback writes the
  // result into it.
  const copyStatus = element(
    'span',
    'copy-label sr-only group-hover:not-sr-only group-focus-within:not-sr-only',
    ''
  );
  copyStatus.dataset.copyLabel = '';
  copyStatus.setAttribute('aria-live', 'polite');
  copyStatus.setAttribute('aria-atomic', 'true');
  copy.appendChild(copyStatus);
  const RESTORE_AFTER_MS = 1400;
  let copyTimer = 0;
  copy.addEventListener('click', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    copy.disabled = true;
    try {
      const copied = await itemActionHandlers?.onCopy(
        String(item.id),
        isSkill ? 'skill' : 'prompt'
      );
      if (!copied) return;
      window.clearTimeout(copyTimer);
      copy.classList.add('copy-flash');
      const iconNode = copy.querySelector('svg');
      if (iconNode) iconNode.replaceWith(icon('m5 12 4.5 4.5L19 7', 'h-3.5 w-3.5'));
      copyTimer = window.setTimeout(() => {
        copy.classList.remove('copy-flash');
        copy.querySelector('svg')?.replaceWith(icon(COPY_PATH, 'h-3.5 w-3.5'));
      }, RESTORE_AFTER_MS);
    } finally {
      copy.disabled = false;
    }
  });
  actions.appendChild(copy);
  return actions;
}

/** The two text lines of a row, plus a search snippet when there is one. */
function fillRowBody(body: HTMLElement, item: ItemResponse, titleId: string): void {
  const heading = element('span', 'flex min-w-0 items-center gap-2');
  const title = element(
    'span',
    'row-title truncate text-[13px] font-medium text-ink lg:group-data-[density=compact]:text-sm',
    item.title
  );
  title.id = titleId;
  heading.appendChild(title);
  if (item.favorite) {
    const star = icon(STAR_PATH, 'row-favorite h-3.5 w-3.5 shrink-0 fill-warning text-warning');
    star.setAttribute('role', 'img');
    star.setAttribute('aria-label', t('library.row.favorite'));
    heading.appendChild(star);
  }
  body.appendChild(heading);

  const meta = element(
    'span',
    'row-meta mt-1 flex min-w-0 items-center gap-1.5 overflow-hidden text-[11px] lg:group-data-[density=compact]:mt-0'
  );
  if (isSkillItem(item)) {
    const badge = createTypeBadge('skill');
    badge.classList.add('shrink-0');
    meta.appendChild(badge);
    const version = createVersionBadge(item.current_version_number);
    version.classList.add('shrink-0', 'max-lg:hidden');
    meta.appendChild(version);
  }
  if (item.category) {
    const category = createPill('category', item.category, item.category_color);
    category.classList.add('min-w-0', 'truncate', 'lg:group-data-[density=compact]:hidden');
    meta.appendChild(category);
  }
  const tags = item.tags ?? [];
  for (const name of tags.slice(0, 3)) {
    const tag = createPill('tag', name, item.tag_colors?.[name]);
    tag.classList.add('min-w-0', 'truncate', 'lg:group-data-[density=compact]:hidden');
    meta.appendChild(tag);
  }
  if (tags.length > 3) {
    const more = element(
      'span',
      'row-more-tags shrink-0 font-medium text-muted-ink lg:group-data-[density=compact]:hidden'
    );
    const count = tags.length - 3;
    const visible = element('span', '', `+${count}`);
    visible.setAttribute('aria-hidden', 'true');
    more.append(visible, element('span', 'sr-only', t('library.row.moreTags', { count })));
    meta.appendChild(more);
  }
  if (meta.childElementCount > 0) body.appendChild(meta);

  const preview = isSkillItem(item)
    ? item.description
    : (item.prompt ?? ('preview' in item ? item.preview : ''));
  if (preview) {
    const line = element(
      'span',
      'row-preview mt-0.5 block truncate font-mono text-[11.5px] leading-4 text-muted-ink lg:group-data-[density=compact]:hidden'
    );
    line.textContent = preview.replace(/\s+/g, ' ').trim();
    if (!isSkillItem(item)) line.setAttribute('aria-hidden', 'true');
    body.appendChild(line);
  }

  if (item.match_context) {
    const snippet = element(
      'span',
      'prompt-match-context mt-0.5 line-clamp-2 text-[11px] italic text-ink-2 lg:group-data-[density=compact]:hidden'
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
  markRowOpen(row, false);

  const hitArea = element(
    'label',
    'row-check flex w-11 shrink-0 cursor-pointer items-center justify-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-lg:w-11 max-lg:opacity-100 lg:w-5'
  );
  const checkbox = element(
    'input',
    'prompt-checkbox size-4 rounded-control accent-accent focus-ring'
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
function attachRowSwipe(row: HTMLLIElement, prompt: PromptItem): void {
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
  if (isOpen) markRowOpen(row, true);

  const status = element('span', STATUS_CLASS);
  status.appendChild(icon(DOC_PATH, 'h-4 w-4'));
  const main = element('span', 'min-w-0 flex-1');
  fillRowBody(main, item, titleId);
  const date = itemTimestamp(item);
  if (date) {
    const time = element(
      'time',
      'row-time hidden w-20 shrink-0 text-right text-[11px] text-muted-ink sm:block',
      formatRowDateOrDash(item.updated_at ?? item.created_at)
    );
    time.dateTime = date.toISOString();
    open.append(status, main, time);
  } else {
    open.append(status, main);
  }
  row.appendChild(open);
  row.appendChild(createRowActions(item));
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
  if (isOpen) markRowOpen(row, true);

  const status = element('span', STATUS_CLASS);
  status.appendChild(icon(DOC_PATH, 'h-4 w-4'));
  const main = element('span', 'min-w-0 flex-1');
  fillRowBody(main, item, titleId);
  const date = itemTimestamp(item);
  if (date) {
    const time = element(
      'time',
      'row-time hidden w-20 shrink-0 text-right text-[11px] text-muted-ink sm:block',
      formatRowDateOrDash(item.updated_at ?? item.created_at)
    );
    time.dateTime = date.toISOString();
    link.append(status, main, time);
  } else {
    link.append(status, main);
  }
  row.appendChild(link);
  row.appendChild(createRowActions(item));
  // A list summary carries no body; the edit action re-fetches the full prompt.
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
    links.find((link) => link.closest('.prompt-item')?.getAttribute('aria-current') === 'true') ??
    links.find((link) => link.tabIndex === 0) ??
    links[0];
  for (const link of links) {
    const tabIndex = link === current ? 0 : -1;
    link.tabIndex = tabIndex;
    const checkbox = link.parentElement?.querySelector<HTMLInputElement>('.prompt-checkbox');
    if (checkbox) checkbox.tabIndex = tabIndex;
  }
}

/** Put the open state, with its highlight, on the row itself. */
function markRowOpen(row: HTMLElement, open: boolean): void {
  if (open) row.setAttribute('aria-current', 'true');
  else row.removeAttribute('aria-current');
  row.classList.toggle(OPEN_ROW_CLASS[0]!, open);
  row.classList.toggle(OPEN_ROW_CLASS[1]!, open);
  row.classList.toggle(OPEN_ROW_CLASS[2]!, open);
}

/** Mark the row of the current selection, if it is in the loaded list (FR-005). */
export function markOpenRow(container: HTMLElement, selection: SelectionState): void {
  const type = selection.kind === 'skill-summary' ? 'skill' : 'prompt';
  // Clear every row first: after a redraw, or a page appended by Load more, a
  // row that was open a moment ago can still carry the mark two rows share.
  const rows = Array.from(container.querySelectorAll<HTMLElement>('.prompt-item'));
  for (const row of rows) markRowOpen(row, false);
  let open: HTMLElement | null = null;
  for (const link of rowElements(container)) {
    const row = link.closest<HTMLElement>('.prompt-item');
    if (!row) continue;
    const isOpen =
      selection.ref !== null && row.dataset.id === selection.ref && row.dataset.itemType === type;
    markRowOpen(row, isOpen);
    if (isOpen) open = link;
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
