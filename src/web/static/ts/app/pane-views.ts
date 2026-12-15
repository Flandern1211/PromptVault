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

import type { PromptResponse } from '@/types';
import { t } from '@/utils/i18n';
import { detectPlaceholders, type PlaceholderToken } from '@/utils/placeholders';
import { createVisibilityBadge, itemPermissions } from './list-row';
import { createPaneMenu, type PaneMenuItem } from './pane-menu';
import {
  BACK_BAR_CLASS,
  backButton,
  button,
  createLabels,
  element,
  FOCUS_RING,
  formatDateTime,
  GRAY_BUTTON,
  heading,
  icon,
  ICONS,
  PRIMARY_BUTTON,
  setFavoriteState,
  STAR_PATH,
} from './pane-dom';
import {
  createDisplayToggle,
  fillPromptContent,
  setMark,
  type PromptDisplay,
  type RenderedHtml,
} from './prompt-display';

export { setFavoriteState } from './pane-dom';

export interface PromptViewHandlers {
  onBack: () => void;
  onCopy: () => void;
  onToggleFavorite: () => void;
  onEdit: () => void;
  onCopyWithVersion: () => void;
  onTabChange: (history: boolean) => void;
  onSharing: () => void;
  onDelete: () => void;
  onDisplayChange: (display: PromptDisplay) => void;
}

export interface PromptViewOptions {
  secondaryView?: { tab: 'history' | 'sharing'; content: HTMLElement };
  display?: PromptDisplay;
  renderedHtml?: RenderedHtml;
}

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

/**
 * "Fill in placeholders": one field per distinct token. `values` holds only
 * filled fields and is the caller's transient state; nothing is stored.
 */
function createPlaceholderForm(
  tokens: PlaceholderToken[],
  values: Map<string, string>,
  host: HTMLElement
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
      host.querySelectorAll<HTMLElement>('mark').forEach((mark) => {
        if (mark.dataset.token === token.raw) setMark(mark, token.raw, input.value);
      });
    });
    wrapper.append(label, input);
    fields.appendChild(wrapper);
  });

  form.append(header, fields);
  return form;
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
  showingSecondaryView: boolean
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
  if (!showingSecondaryView) actions.appendChild(copyBar);

  actions.appendChild(createPaneMenu(menuItems(prompt, handlers)));
  return actions;
}

export function createPromptView(
  prompt: PromptResponse,
  values: Map<string, string>,
  viewTitle: string,
  handlers: PromptViewHandlers,
  options: PromptViewOptions = {}
): HTMLElement {
  const { secondaryView, display = 'raw', renderedHtml = null } = options;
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
  const headingGroup = element('div', 'min-w-0 flex-1 max-lg:px-4 max-lg:pt-4');
  headingGroup.append(
    heading(
      'text-2xl font-semibold leading-tight text-gray-900 [overflow-wrap:anywhere] dark:text-gray-100',
      prompt.title
    ),
    createVisibilityBadge(prompt)
  );
  header.append(headingGroup, createActions(prompt, viewTitle, handlers, Boolean(secondaryView)));

  const body = element('div', 'min-w-0 px-4 lg:px-0');
  const tabs = element(
    'nav',
    'mb-4 flex flex-wrap gap-x-4 border-b border-gray-200 dark:border-gray-700'
  );
  tabs.setAttribute('aria-label', t('version.paneViews'));
  const views = [
    { id: 'prompt', label: t('version.promptTab'), select: () => handlers.onTabChange(false) },
    { id: 'history', label: t('version.history'), select: () => handlers.onTabChange(true) },
  ];
  if (prompt.share_count !== undefined) {
    views.push({ id: 'sharing', label: t('sharing.tab'), select: handlers.onSharing });
  }
  for (const { id, label, select } of views) {
    const tab = button(
      `min-h-11 border-b-2 border-transparent px-2 text-sm font-medium aria-[current=page]:border-blue-700 aria-[current=page]:text-blue-700 dark:aria-[current=page]:text-blue-300 ${FOCUS_RING}`,
      label
    );
    tab.dataset.paneFocus = `${id}-tab`;
    if (id === (secondaryView?.tab ?? 'prompt')) tab.setAttribute('aria-current', 'page');
    tab.addEventListener('click', select);
    tabs.append(tab);
  }
  article.append(header, body);
  body.append(tabs);
  if (secondaryView) {
    body.append(secondaryView.content);
    return article;
  }
  body.append(createLabels(prompt), createFacts(prompt));

  const tokens = detectPlaceholders(prompt.prompt);
  const host = element('div', 'pane-content-host');
  fillPromptContent(host, prompt.prompt, values, display, renderedHtml);
  if (tokens.length > 0) body.appendChild(createPlaceholderForm(tokens, values, host));

  const box = element(
    'div',
    'mt-6 rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 lg:p-6'
  );
  const boxHeader = element('div', 'flex flex-wrap items-center justify-between gap-2');
  boxHeader.append(
    element(
      'p',
      'text-xs font-medium text-gray-600 dark:text-gray-300',
      t('library.pane.promptLength', { count: prompt.prompt.length })
    ),
    createDisplayToggle(display, handlers.onDisplayChange)
  );
  box.append(boxHeader, host);
  body.appendChild(box);

  return article;
}
