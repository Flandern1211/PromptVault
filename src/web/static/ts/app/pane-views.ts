/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * DOM builders for the states of the reading pane (014-library-reading-pane).
 *
 * Everything is built with createElement/textContent: prompt content,
 * placeholder tokens and the values typed into the fields are never parsed as
 * HTML. The preview and the copied text come from the same substitution, so
 * they cannot drift.
 */

import type { PromptResponse, SkillSummary } from '@/types';
import { getCurrentLanguage, t } from '@/utils/i18n';
import { detectPlaceholders, type PlaceholderToken } from '@/utils/placeholders';
import { createTypeBadge } from '@/skills/skill-card';
import { createPill, itemPermissions, parseTimestamp } from './list-row';
import { createPaneMenu, type PaneMenuItem } from './pane-menu';

export interface PromptViewHandlers {
  onBack: () => void;
  onCopy: () => void;
  onToggleFavorite: () => void;
  onEdit: () => void;
  onCopyWithVersion: () => void;
  onTabChange: (history: boolean) => void;
  onShare: () => void;
  onDelete: () => void;
}

const FOCUS_RING =
  'focus:outline-none focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[#4a90e2]';
const PRIMARY_BUTTON = `inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 lg:min-h-10 ${FOCUS_RING}`;
const GRAY_BUTTON = `inline-flex min-h-11 items-center justify-center rounded-md bg-gray-200 px-4 text-sm font-medium text-gray-900 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600 lg:min-h-10 ${FOCUS_RING}`;
const OPEN_MARK =
  'rounded bg-amber-100 px-0.5 font-medium text-amber-900 dark:bg-amber-900/60 dark:text-amber-100';
const FILLED_MARK =
  'rounded bg-blue-100 px-0.5 font-medium text-blue-900 dark:bg-blue-900/60 dark:text-blue-100';
const STAR_PATH = 'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9 6.75 19.6l1-5.8L3.5 9.7l5.9-.9z';
const ICONS = {
  nothing: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  notFound: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9.5 9.5a2.5 2.5 0 015 0c0 1.7-2.5 2-2.5 4M12 17h.01',
  back: 'M15 5l-7 7 7 7',
  copy: 'M9 8h10a1 1 0 011 1v10a1 1 0 01-1 1H9a1 1 0 01-1-1V9a1 1 0 011-1zM16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3',
} as const;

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

function button(className: string, label?: string): HTMLButtonElement {
  const node = element('button', className, label);
  node.type = 'button';
  return node;
}

function icon(path: string, className: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.appendChild(shape);
  return svg;
}

function heading(className: string, text: string): HTMLHeadingElement {
  // The outline is inset: the full-screen heading reaches the screen edges.
  const title = element(
    'h2',
    `pane-title focus:outline-none focus-visible:outline-3 focus-visible:outline-solid focus-visible:-outline-offset-3 focus-visible:outline-[#4a90e2] ${className}`,
    text
  );
  title.tabIndex = -1;
  title.dataset.paneFocus = 'title';
  return title;
}

/** The Back control of the full-screen pane, below `lg` only. */
function backButton(viewTitle: string, onBack: () => void): HTMLButtonElement {
  const back = button(
    `pane-back mr-auto inline-flex h-11 min-w-11 items-center gap-1 rounded-md pl-1 pr-3 text-[0.9375rem] font-medium text-gray-900 dark:text-gray-100 lg:hidden ${FOCUS_RING}`
  );
  back.dataset.paneFocus = 'back';
  back.setAttribute('aria-label', t('library.pane.back', { view: viewTitle }));
  back.append(icon(ICONS.back, 'h-6 w-6'), element('span', '', viewTitle));
  back.addEventListener('click', onBack);
  return back;
}

const BACK_BAR_CLASS =
  'flex h-15 shrink-0 items-center gap-2 border-b border-gray-200 bg-white px-2 dark:border-gray-700 dark:bg-gray-800 lg:hidden';

export interface MessageViewOptions {
  icon: 'nothing' | 'notFound';
  title: string;
  body: string;
  action?: { label: string; onClick: () => void };
  /** Adds the Back bar of the full-screen pane. */
  back?: { viewTitle: string; onBack: () => void };
}

/** Nothing selected, not found and load error. */
export function createMessageView(options: MessageViewOptions): HTMLElement {
  const view = element('div', 'pane-message flex min-h-full flex-col');
  if (options.back) {
    const bar = element('div', BACK_BAR_CLASS);
    bar.appendChild(backButton(options.back.viewTitle, options.back.onBack));
    view.appendChild(bar);
  }
  const center = element('div', 'flex flex-1 items-center justify-center p-8 text-center');
  const box = element('div', 'max-w-sm');
  box.append(
    icon(ICONS[options.icon], 'mx-auto h-10 w-10 text-gray-400 dark:text-gray-500'),
    heading('mt-4 text-lg font-semibold text-gray-900 dark:text-gray-100', options.title),
    element('p', 'mt-1 text-sm text-gray-600 dark:text-gray-300', options.body)
  );
  if (options.action) {
    const action = button(`pane-action mt-5 ${GRAY_BUTTON}`, options.action.label);
    action.addEventListener('click', options.action.onClick);
    box.appendChild(action);
  }
  center.appendChild(box);
  view.appendChild(center);
  return view;
}

export function createLoadingView(back: { viewTitle: string; onBack: () => void }): HTMLElement {
  const view = element('div', 'pane-loading flex min-h-full flex-col');
  const bar = element('div', BACK_BAR_CLASS);
  bar.appendChild(backButton(back.viewTitle, back.onBack));
  const status = element(
    'p',
    'p-8 text-sm text-gray-600 dark:text-gray-300',
    t('messages.loading')
  );
  status.setAttribute('role', 'status');
  view.append(bar, status);
  return view;
}

function formatDateTime(value: string | null | undefined): string | null {
  const date = parseTimestamp(value);
  if (!date) return null;
  return new Intl.DateTimeFormat(getCurrentLanguage() || 'en', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/** Category, tags and sharing badges. */
function createLabels(prompt: PromptResponse): HTMLDivElement {
  const labels = element('div', 'pane-labels mt-3 flex flex-wrap items-center gap-1.5 text-sm');
  if (prompt.category) {
    labels.appendChild(createPill('category', prompt.category, prompt.category_color));
  }
  for (const tag of prompt.tags ?? []) {
    const pill = createPill('tag', tag, prompt.tag_colors?.[tag]);
    pill.classList.add('[overflow-wrap:anywhere]');
    labels.appendChild(pill);
  }
  // 007-prompt-sharing: an explicit grant wins over legacy public visibility.
  if (prompt.shared) {
    labels.appendChild(
      element(
        'span',
        'shared-badge rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-800 dark:bg-green-900/60 dark:text-green-100',
        t('sharing.badge')
      )
    );
  } else if (prompt.legacy_public) {
    labels.appendChild(
      element(
        'span',
        'legacy-public-badge rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
        t('sharing.legacy_public_badge')
      )
    );
  }
  return labels;
}

function createFacts(prompt: PromptResponse): HTMLParagraphElement {
  const updated = formatDateTime(prompt.updated_at ?? prompt.created_at);
  const facts = [
    prompt.semantic_version
      ? t('library.pane.version', {
          version: prompt.semantic_version,
          interpolation: { escapeValue: false },
        })
      : t('version.unversioned'),
    updated
      ? t('library.pane.updated', { date: updated, interpolation: { escapeValue: false } })
      : null,
    prompt.owner_name
      ? t('library.pane.owner', {
          name: prompt.owner_name,
          interpolation: { escapeValue: false },
        })
      : null,
  ];
  return element(
    'p',
    'pane-facts mt-2 text-sm text-gray-600 [overflow-wrap:anywhere] dark:text-gray-300',
    facts.filter(Boolean).join(' · ')
  );
}

function setMark(mark: HTMLElement, token: string, value: string | undefined): void {
  const filled = value !== undefined && value !== '';
  mark.textContent = filled ? value : token;
  mark.className = filled ? FILLED_MARK : OPEN_MARK;
  mark.dataset.filled = String(filled);
}

/** The prompt text with every placeholder wrapped in a <mark>. */
function createContent(
  content: string,
  tokens: PlaceholderToken[],
  values: Map<string, string>
): HTMLDivElement {
  const text = element(
    'div',
    'pane-content mt-3 max-w-[68ch] whitespace-pre-wrap text-base leading-relaxed text-gray-900 [overflow-wrap:anywhere] dark:text-gray-100'
  );
  if (tokens.length === 0) {
    text.textContent = content;
    return text;
  }
  const pattern = new RegExp(
    `(${[...tokens]
      .sort((a, b) => b.raw.length - a.raw.length)
      .map((token) => token.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|')})`
  );
  // With a capture group, odd indices of the split are the matched tokens.
  content.split(pattern).forEach((chunk, index) => {
    if (index % 2 === 0) {
      if (chunk) text.appendChild(document.createTextNode(chunk));
      return;
    }
    const mark = document.createElement('mark');
    mark.dataset.token = chunk;
    setMark(mark, chunk, values.get(chunk));
    text.appendChild(mark);
  });
  return text;
}

/**
 * "Fill in placeholders": one field per distinct token. `values` holds only
 * filled fields and is the caller's transient state; nothing is stored.
 */
function createPlaceholderForm(
  tokens: PlaceholderToken[],
  values: Map<string, string>,
  content: HTMLElement
): HTMLFormElement {
  const form = element(
    'form',
    'pane-placeholders mt-6 rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800'
  );
  form.setAttribute('aria-labelledby', 'pane-placeholders-title');
  form.addEventListener('submit', (event) => event.preventDefault());

  const header = element('div', 'flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1');
  const title = element(
    'h3',
    'text-sm font-semibold text-gray-900 dark:text-gray-100',
    t('placeholders.title')
  );
  title.id = 'pane-placeholders-title';
  header.append(
    title,
    element('p', 'text-xs text-gray-600 dark:text-gray-300', t('placeholders.hint'))
  );

  const fields = element('div', 'mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3');
  tokens.forEach((token, index) => {
    const id = `pane-placeholder-${index}`;
    const wrapper = element('div', 'min-w-0');
    // [NAME] and {NAME} share a label: show the whole token to tell them apart.
    const ambiguous = tokens.some((other) => other !== token && other.label === token.label);
    const label = element(
      'label',
      'mb-1 block text-sm font-medium text-gray-700 [overflow-wrap:anywhere] dark:text-gray-300',
      ambiguous ? token.raw : token.label
    );
    label.htmlFor = id;
    const input = element(
      'input',
      `h-11 w-full rounded-md border-2 border-gray-300 bg-white px-3 text-base text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 ${FOCUS_RING}`
    );
    input.type = 'text';
    input.id = id;
    input.autocomplete = 'off';
    input.dataset.paneFocus = `field-${index}`;
    input.value = values.get(token.raw) ?? '';
    input.addEventListener('input', () => {
      if (input.value === '') values.delete(token.raw);
      else values.set(token.raw, input.value);
      content.querySelectorAll<HTMLElement>('mark').forEach((mark) => {
        if (mark.dataset.token === token.raw) setMark(mark, token.raw, input.value);
      });
    });
    wrapper.append(label, input);
    fields.appendChild(wrapper);
  });

  form.append(header, fields);
  return form;
}

export function setFavoriteState(control: HTMLElement, isFavorite: boolean): void {
  control.setAttribute('aria-pressed', String(isFavorite));
  const label = isFavorite ? t('actions.removeFavorite') : t('actions.addFavorite');
  control.setAttribute('aria-label', label);
  control.title = label;
  control.querySelector('svg')?.classList.toggle('fill-amber-500', isFavorite);
}

function menuItems(prompt: PromptResponse, handlers: PromptViewHandlers): PaneMenuItem[] {
  const { canEdit, isOwner } = itemPermissions(prompt);
  const items: Array<PaneMenuItem | false> = [
    canEdit && { className: 'edit-btn', label: t('actions.edit'), onSelect: handlers.onEdit },
    {
      className: 'copy-with-version-btn',
      label: t('version.copyWithMetadata'),
      description: t('version.copyWithMetadataDescription'),
      onSelect: handlers.onCopyWithVersion,
    },
    isOwner && { className: 'share-btn', label: t('sharing.share'), onSelect: handlers.onShare },
    isOwner && {
      className: 'delete-btn',
      label: t('trash.move'),
      danger: true,
      onSelect: handlers.onDelete,
    },
  ];
  return items.filter((item): item is PaneMenuItem => item !== false);
}

/** Pinned actions: Back (below `lg`), favourite, Copy and the "…" menu. */
function createActions(
  prompt: PromptResponse,
  viewTitle: string,
  handlers: PromptViewHandlers,
  showingHistory: boolean
): HTMLDivElement {
  const actions = element(
    'div',
    'pane-actions flex shrink-0 items-center gap-2 max-lg:sticky max-lg:top-0 max-lg:z-10 max-lg:order-first max-lg:h-15 max-lg:border-b max-lg:border-gray-200 max-lg:bg-white max-lg:px-2 max-lg:dark:border-gray-700 max-lg:dark:bg-gray-800'
  );
  actions.appendChild(backButton(viewTitle, handlers.onBack));

  if (itemPermissions(prompt).isOwner) {
    const favorite = button(
      `favorite-btn flex h-11 w-11 items-center justify-center rounded-md text-amber-600 hover:bg-gray-200 dark:text-amber-400 dark:hover:bg-gray-700 lg:h-10 lg:w-10 ${FOCUS_RING}`
    );
    favorite.dataset.id = String(prompt.id);
    favorite.dataset.paneFocus = 'favorite';
    favorite.appendChild(icon(STAR_PATH, 'h-5 w-5'));
    setFavoriteState(favorite, Boolean(prompt.favorite));
    favorite.addEventListener('click', handlers.onToggleFavorite);
    actions.appendChild(favorite);
  }

  // Below `lg`, Copy is pinned to the bottom of the screen (FR-048).
  const copyBar = element(
    'div',
    'pane-copy max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:border-t max-lg:border-gray-200 max-lg:bg-white max-lg:p-4 max-lg:dark:border-gray-700 max-lg:dark:bg-gray-800'
  );
  const copy = button(`copy-btn ${PRIMARY_BUTTON} max-lg:w-full max-lg:text-base`);
  copy.dataset.id = String(prompt.id);
  copy.dataset.paneFocus = 'copy';
  const copyLabel = element('span', '', t('actions.copy'));
  copyLabel.dataset.copyLabel = '';
  copy.append(icon(ICONS.copy, 'h-5 w-5'), copyLabel);
  copy.addEventListener('click', handlers.onCopy);
  copyBar.appendChild(copy);
  if (!showingHistory) actions.appendChild(copyBar);

  actions.appendChild(createPaneMenu(menuItems(prompt, handlers)));
  return actions;
}

export function createPromptView(
  prompt: PromptResponse,
  values: Map<string, string>,
  viewTitle: string,
  handlers: PromptViewHandlers,
  historyView?: HTMLElement
): HTMLElement {
  const article = element(
    'article',
    // 840 px less the 40 px gutters leaves the 760 px reading column (FR-047).
    'pane-article mx-auto flex w-full max-w-[840px] flex-col pb-24 lg:px-10 lg:pb-10'
  );
  article.dataset.id = String(prompt.id);

  // From `lg` the title and the actions form one pinned header. Below it the
  // wrapper dissolves so the actions become the Back bar above the title.
  const header = element(
    'div',
    'max-lg:contents lg:sticky lg:top-0 lg:z-10 lg:flex lg:items-start lg:gap-4 lg:bg-gray-50 lg:pb-3 lg:pt-6 lg:dark:bg-gray-900'
  );
  header.append(
    heading(
      'min-w-0 flex-1 text-2xl font-semibold leading-tight text-gray-900 [overflow-wrap:anywhere] dark:text-gray-100 max-lg:px-4 max-lg:pt-4',
      prompt.title
    ),
    createActions(prompt, viewTitle, handlers, Boolean(historyView))
  );

  const body = element('div', 'min-w-0 px-4 lg:px-0');
  const tabs = element('nav', 'mb-4 flex gap-4 border-b border-gray-200 dark:border-gray-700');
  tabs.setAttribute('aria-label', t('version.paneViews'));
  for (const history of [false, true]) {
    const tab = button(
      `min-h-11 border-b-2 border-transparent px-2 text-sm font-medium aria-[current=page]:border-blue-700 aria-[current=page]:text-blue-700 dark:aria-[current=page]:text-blue-300 ${FOCUS_RING}`,
      t(history ? 'version.history' : 'version.promptTab')
    );
    tab.dataset.paneFocus = history ? 'history-tab' : 'prompt-tab';
    if (history === Boolean(historyView)) tab.setAttribute('aria-current', 'page');
    tab.addEventListener('click', () => handlers.onTabChange(history));
    tabs.append(tab);
  }
  article.append(header, body);
  body.append(tabs);
  if (historyView) {
    body.append(historyView);
    return article;
  }
  body.append(createLabels(prompt), createFacts(prompt));

  const tokens = detectPlaceholders(prompt.prompt);
  const content = createContent(prompt.prompt, tokens, values);
  if (tokens.length > 0) body.appendChild(createPlaceholderForm(tokens, values, content));

  const box = element(
    'div',
    'mt-6 rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 lg:p-6'
  );
  box.append(
    element(
      'p',
      'text-xs font-medium text-gray-600 dark:text-gray-300',
      t('library.pane.promptLength', { count: prompt.prompt.length })
    ),
    content
  );
  body.appendChild(box);

  return article;
}

export function createSkillView(skill: SkillSummary, onOpen: () => void): HTMLElement {
  const article = element('article', 'pane-skill mx-auto w-full max-w-[760px] p-8');
  const header = element('div', 'flex flex-wrap items-start gap-4');
  const names = element('div', 'min-w-0 flex-1');
  names.append(
    createTypeBadge('skill'),
    heading(
      'mt-2 text-2xl font-semibold text-gray-900 [overflow-wrap:anywhere] dark:text-gray-100',
      skill.title
    )
  );
  const open = button(`skill-open-btn ${PRIMARY_BUTTON}`, t('library.skill.open'));
  open.dataset.paneFocus = 'open';
  open.addEventListener('click', onOpen);
  header.append(names, open);

  const updated = formatDateTime(skill.updated_at ?? skill.created_at);
  const facts = [
    skill.category,
    ...(skill.tags ?? []),
    t('skills.detail.files', { count: skill.file_count }),
    updated
      ? t('library.pane.updated', { date: updated, interpolation: { escapeValue: false } })
      : null,
  ];

  article.append(
    header,
    element(
      'p',
      'skill-description mt-3 max-w-[60ch] text-base text-gray-700 [overflow-wrap:anywhere] dark:text-gray-300',
      skill.description || t('skills.detail.noDescription')
    ),
    element(
      'p',
      'mt-3 text-sm text-gray-600 [overflow-wrap:anywhere] dark:text-gray-300',
      facts.filter(Boolean).join(' · ')
    ),
    element(
      'p',
      'mt-8 rounded-md border border-dashed border-gray-300 p-3 text-sm text-gray-600 dark:border-gray-600 dark:text-gray-300',
      t('library.skill.note')
    )
  );
  return article;
}
