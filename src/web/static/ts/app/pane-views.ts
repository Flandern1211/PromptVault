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
import { createTypeBadge, createVersionBadge } from '@/skills/skill-card';
import { formatBytes } from '@/skills/skill-messages';
import { itemPermissions } from '@/items/permissions';
import { parseTimestamp } from './dates';
import { COPY_PATH, createPill } from './list-row';
import { createPaneMenu, type PaneMenuItem } from './pane-menu';
import { createFavoriteControl } from './favorite-control';

export interface PromptViewHandlers {
  onBack: () => void;
  onCopy: () => void;
  onToggleFavorite: () => Promise<void>;
  onFavoriteToggle: (next: boolean) => Promise<boolean | null>;
  onCopyPrompt: () => Promise<boolean>;
  onEdit: () => void;
  onCopyWithVersion: () => void;
  onHistory: () => void;
  onShare: () => void;
  onDelete: () => void;
}

const FOCUS_RING =
  'focus:outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent';
const PRIMARY_BUTTON = `inline-flex h-8 items-center justify-center gap-1.5 rounded-control bg-accent-solid px-3 text-xs font-semibold text-white shadow-raised hover:bg-accent-solid-hover ${FOCUS_RING}`;
const GRAY_BUTTON = `inline-flex h-8 items-center justify-center rounded-control border border-line bg-surface px-3 text-xs font-medium text-ink-2 hover:bg-raised ${FOCUS_RING}`;
const OPEN_MARK = 'rounded-sm bg-warning/15 px-0.5 font-medium text-warning';
const FILLED_MARK = 'rounded-sm bg-accent-soft px-0.5 font-medium text-ink';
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
    `pane-title focus:outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-3 focus-visible:outline-accent ${className}`,
    text
  );
  title.tabIndex = -1;
  title.dataset.paneFocus = 'title';
  return title;
}

/** The Back control of the full-screen pane, below `lg` only. */
function backButton(viewTitle: string, onBack: () => void): HTMLButtonElement {
  const back = button(
    `pane-back mr-auto inline-flex h-8 min-w-8 items-center gap-1 rounded-control pl-1 pr-2 text-xs font-medium text-ink-2 hover:bg-hover lg:hidden ${FOCUS_RING}`
  );
  back.dataset.paneFocus = 'back';
  back.setAttribute('aria-label', t('library.pane.back', { view: viewTitle }));
  back.append(icon(ICONS.back, 'h-6 w-6'), element('span', '', viewTitle));
  back.addEventListener('click', onBack);
  return back;
}

const BACK_BAR_CLASS =
  'flex h-11 shrink-0 items-center gap-2 border-b border-line bg-surface px-3 lg:hidden';

export interface MessageViewOptions {
  icon: 'nothing' | 'notFound';
  title: string;
  body: string;
  action?: { label: string; onClick: () => void };
  /** Adds the Back bar of the full-screen pane. */
  back?: { viewTitle: string; onBack: () => void };
  /** Text this device still holds (the list's preview), shown as readable content. */
  preview?: string;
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
    icon(ICONS[options.icon], 'mx-auto h-8 w-8 text-faint'),
    heading('mt-4 text-base font-semibold text-ink', options.title),
    element('p', 'mt-1 text-xs text-muted-ink', options.body)
  );
  if (options.preview) {
    // What this device still has of the item, readable while offline.
    box.appendChild(
      element(
        'p',
        'pane-offline-preview mt-4 whitespace-pre-wrap rounded-card border border-line bg-raised p-3 text-left text-xs text-ink-2 [overflow-wrap:anywhere]',
        options.preview
      )
    );
  }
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
  const status = element('p', 'p-8 text-xs text-muted-ink', t('messages.loading'));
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
        'shared-badge rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success dark:bg-canvas/60 dark:text-success',
        t('sharing.badge')
      )
    );
  } else if (prompt.legacy_public) {
    labels.appendChild(
      element(
        'span',
        'legacy-public-badge rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning dark:bg-canvas/60 dark:text-warning',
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
    'pane-facts mt-2 text-xs text-muted-ink [overflow-wrap:anywhere]',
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
    'pane-content mt-3 max-w-[68ch] whitespace-pre-wrap text-base leading-[1.6] text-ink [overflow-wrap:anywhere]'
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
    'pane-placeholders mt-6 rounded-card border border-line bg-surface p-4'
  );
  form.setAttribute('aria-labelledby', 'pane-placeholders-title');
  form.addEventListener('submit', (event) => event.preventDefault());

  const header = element('div', 'flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1');
  const title = element('h3', 'text-xs font-semibold text-ink', t('placeholders.title'));
  title.id = 'pane-placeholders-title';
  header.append(title, element('p', 'text-[11px] text-muted-ink', t('placeholders.hint')));

  const fields = element('div', 'mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3');
  tokens.forEach((token, index) => {
    const id = `pane-placeholder-${index}`;
    const wrapper = element('div', 'min-w-0');
    // [NAME] and {NAME} share a label: show the whole token to tell them apart.
    const ambiguous = tokens.some((other) => other !== token && other.label === token.label);
    const label = element(
      'label',
      'mb-1 block text-xs font-medium text-ink-2 [overflow-wrap:anywhere]',
      ambiguous ? token.raw : token.label
    );
    label.htmlFor = id;
    const input = element(
      'input',
      `h-10 w-full rounded-control border border-line bg-canvas px-2.5 text-base text-ink ${FOCUS_RING}`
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
  control.querySelector('svg')?.classList.toggle('fill-warning', isFavorite);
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
    { className: 'history-btn', label: t('version.history'), onSelect: handlers.onHistory },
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
  handlers: PromptViewHandlers
): HTMLDivElement {
  const actions = element(
    'div',
    'pane-actions flex shrink-0 items-center gap-1.5 max-lg:sticky max-lg:top-0 max-lg:z-10 max-lg:order-first max-lg:h-11 max-lg:border-b max-lg:border-line max-lg:bg-surface max-lg:px-3'
  );
  actions.appendChild(backButton(viewTitle, handlers.onBack));

  if (itemPermissions(prompt).isOwner) {
    // The same star as the row's: its click asks for the opposite of what it
    // shows, the app stores that value, and the answer is what it shows after.
    const favorite = createFavoriteControl(
      String(prompt.id),
      Boolean(prompt.favorite),
      handlers.onFavoriteToggle
    );
    favorite.dataset.paneFocus = 'favorite';
    actions.appendChild(favorite);
  }

  // Below `lg`, Copy is pinned to the bottom of the screen (FR-048). It copies
  // through the same action as the row, so both share one code path.
  const copyBar = element(
    'div',
    'pane-copy max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:border-t max-lg:border-line max-lg:bg-surface max-lg:p-3'
  );
  const copy = button(`copy-btn ${PRIMARY_BUTTON} max-lg:w-full max-lg:text-base`);
  copy.dataset.id = String(prompt.id);
  copy.dataset.paneFocus = 'copy';
  const copyLabel = element('span', '', t('actions.copy'));
  copyLabel.dataset.copyLabel = '';
  copy.append(icon(COPY_PATH, 'h-5 w-5'), copyLabel);
  copy.addEventListener('click', () => {
    void handlers.onCopyPrompt();
  });
  copyBar.appendChild(copy);
  actions.appendChild(copyBar);

  actions.appendChild(createPaneMenu(menuItems(prompt, handlers)));
  return actions;
}

export function createPromptView(
  prompt: PromptResponse,
  values: Map<string, string>,
  viewTitle: string,
  handlers: PromptViewHandlers
): HTMLElement {
  const article = element(
    'article',
    // The panel is 600 px wide; keep a comfortable reading column inside it.
    // Below `lg` a fixed Copy bar sits at the bottom (FR-048): keep the last
    // line clear of it, including the home indicator on phones.
    'pane-article mx-auto flex w-full max-w-[720px] flex-col px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:px-8 lg:pb-10'
  );
  article.dataset.id = String(prompt.id);

  // From `lg` the title and the actions form one pinned header. Below it the
  // wrapper dissolves so the actions become the Back bar above the title.
  const header = element(
    'div',
    'max-lg:contents lg:sticky lg:top-0 lg:z-10 lg:flex lg:items-start lg:gap-3 lg:bg-surface lg:pb-3 lg:pt-5'
  );
  header.append(
    heading(
      'min-w-0 flex-1 text-2xl font-semibold leading-[1.3] tracking-[-0.02em] text-ink [overflow-wrap:anywhere] max-lg:px-4 max-lg:pt-4',
      prompt.title
    ),
    createActions(prompt, viewTitle, handlers)
  );

  const body = element('div', 'min-w-0 px-4 lg:px-0');
  body.append(createLabels(prompt), createFacts(prompt));

  const tokens = detectPlaceholders(prompt.prompt);
  const content = createContent(prompt.prompt, tokens, values);
  if (tokens.length > 0) body.appendChild(createPlaceholderForm(tokens, values, content));

  const box = element('div', 'mt-6 rounded-card border border-line bg-canvas p-4');
  box.append(
    element(
      'p',
      'text-[11px] font-medium text-muted-ink',
      t('library.pane.promptLength', { count: prompt.prompt.length })
    ),
    content
  );
  body.appendChild(box);

  article.append(header, body);
  return article;
}

export function createSkillView(
  skill: SkillSummary,
  onOpen: () => void,
  onFavorite: (next: boolean) => Promise<boolean | null>
): HTMLElement {
  const article = element('article', 'pane-skill mx-auto w-full max-w-[720px] p-6 lg:p-8');
  const header = element('div', 'flex flex-wrap items-start justify-between gap-4');
  const names = element('div', 'min-w-0 flex-1');
  const badges = element('div', 'flex flex-wrap items-center gap-1.5');
  badges.appendChild(createTypeBadge('skill'));
  const versionBadge = createVersionBadge(skill.current_version_number);
  badges.appendChild(versionBadge);
  const titleEl = heading(
    'mt-2 text-2xl font-semibold leading-tight text-ink [overflow-wrap:anywhere]',
    skill.title
  );
  names.append(badges, titleEl);
  const controls = element('div', 'flex shrink-0 flex-nowrap items-center gap-2');
  if (itemPermissions(skill).isOwner) {
    // Same star as everywhere else: it shows the stored flag and its click
    // stores the opposite through the skills' own metadata.
    const favorite = createFavoriteControl(String(skill.id), Boolean(skill.favorite), onFavorite);
    favorite.dataset.paneFocus = 'favorite';
    controls.appendChild(favorite);
  }
  const open = button(
    `skill-open-btn ${PRIMARY_BUTTON} whitespace-nowrap`,
    t('library.skill.open')
  );
  open.dataset.paneFocus = 'open';
  open.addEventListener('click', onOpen);
  controls.appendChild(open);
  header.append(names, controls);

  const updated = formatDateTime(skill.updated_at ?? skill.created_at);
  const facts = [
    skill.skill_identifier,
    skill.category,
    t('skills.detail.files', { count: skill.file_count }),
    formatBytes(skill.total_bytes),
    updated
      ? t('library.pane.updated', { date: updated, interpolation: { escapeValue: false } })
      : null,
  ].filter(Boolean);

  const tagsRow = element('div', 'mt-3 flex flex-wrap gap-1.5');
  for (const tag of skill.tags ?? []) {
    tagsRow.appendChild(
      element(
        'span',
        'rounded-md border border-line bg-raised px-2 py-0.5 text-xs text-ink-2 dark:border-line dark:text-ink-2',
        tag
      )
    );
  }

  article.append(
    header,
    element(
      'p',
      'skill-description mt-3 max-w-[60ch] text-sm leading-relaxed text-ink-2 [overflow-wrap:anywhere]',
      skill.description || t('skills.detail.noDescription')
    ),
    tagsRow,
    element(
      'p',
      'skill-facts mt-3 text-xs text-muted-ink [overflow-wrap:anywhere]',
      facts.join(' · ')
    ),
    element(
      'p',
      'mt-8 rounded-card border border-line bg-canvas p-3 text-xs leading-relaxed text-muted-ink dark:border-line dark:bg-canvas',
      t('library.skill.note')
    )
  );
  return article;
}
