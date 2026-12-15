/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * The prompt text in the reading pane, raw or rendered (#57).
 *
 * Raw text is built with text nodes. The rendered view inserts only HTML the
 * server has sanitised (the skill-instructions pipeline: markdown-it with raw
 * HTML off, then the nh3 allow-list). Either way every placeholder is wrapped
 * in a <mark>, so the "Fill in placeholders" fields keep updating it.
 */

import type { PromptResponse } from '@/types';
import { APIRequestError, apiGet } from '@/utils/api';
import { t } from '@/utils/i18n';
import { detectPlaceholders, type PlaceholderToken } from '@/utils/placeholders';
import { html, raw } from '@/utils/safe-html';
import { button, element, FOCUS_RING } from './pane-dom';
import { reportAppIssue } from './shared';

/** How the prompt text is shown (#57). Raw is the default. */
export type PromptDisplay = 'raw' | 'rendered';

/**
 * The rendered HTML of the prompt text: `null` while it loads, `false` when it
 * could not be loaded.
 */
export type RenderedHtml = string | null | false;

const OPEN_MARK =
  'rounded bg-amber-100 px-0.5 font-medium text-amber-900 dark:bg-amber-900/60 dark:text-amber-100';
const FILLED_MARK =
  'rounded bg-blue-100 px-0.5 font-medium text-blue-900 dark:bg-blue-900/60 dark:text-blue-100';
export function setMark(mark: HTMLElement, token: string, value: string | undefined): void {
  const filled = value !== undefined && value !== '';
  mark.textContent = filled ? value : token;
  mark.className = filled ? FILLED_MARK : OPEN_MARK;
  mark.dataset.filled = String(filled);
}

function placeholderPattern(tokens: PlaceholderToken[]): RegExp {
  return new RegExp(
    `(${[...tokens]
      .sort((a, b) => b.raw.length - a.raw.length)
      .map((token) => token.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|')})`
  );
}

/** Text with every placeholder wrapped in a <mark>, as nodes. */
function markedNodes(text: string, pattern: RegExp, values: Map<string, string>): Node[] {
  const nodes: Node[] = [];
  // With a capture group, odd indices of the split are the matched tokens.
  text.split(pattern).forEach((chunk, index) => {
    if (index % 2 === 0) {
      if (chunk) nodes.push(document.createTextNode(chunk));
      return;
    }
    const mark = document.createElement('mark');
    mark.dataset.token = chunk;
    setMark(mark, chunk, values.get(chunk));
    nodes.push(mark);
  });
  return nodes;
}

const RAW_CONTENT_CLASS =
  'pane-content mt-3 max-w-[68ch] whitespace-pre-wrap text-base leading-relaxed text-gray-900 [overflow-wrap:anywhere] dark:text-gray-100';
const RENDERED_CONTENT_CLASS =
  'pane-content pane-rendered rendered-markdown mt-3 max-w-[68ch] text-base text-gray-900 dark:text-gray-100';

/**
 * Fill `host` with the prompt text: raw, or the server-sanitised rendering.
 * Placeholders are wrapped in a <mark> either way, so the fields above keep
 * updating them (#57).
 */
export function fillPromptContent(
  host: HTMLElement,
  content: string,
  values: Map<string, string>,
  display: PromptDisplay,
  renderedHtml: RenderedHtml
): void {
  const tokens = detectPlaceholders(content);
  const pattern = tokens.length > 0 ? placeholderPattern(tokens) : null;
  host.dataset.display = display;

  if (display === 'raw' || renderedHtml === false) {
    const text = element('div', RAW_CONTENT_CLASS);
    if (pattern) text.append(...markedNodes(content, pattern, values));
    else text.textContent = content;
    host.replaceChildren(text);
    if (display === 'rendered') {
      // Offline or refused: show the raw text and say why.
      host.prepend(
        element(
          'p',
          'pane-rendered-error mt-3 text-sm text-gray-600 dark:text-gray-300',
          t('library.pane.display.renderError')
        )
      );
    }
    return;
  }

  if (renderedHtml === null) {
    const status = element(
      'p',
      'pane-rendered-loading mt-3 text-sm text-gray-600 dark:text-gray-300',
      t('messages.loading')
    );
    status.setAttribute('role', 'status');
    host.replaceChildren(status);
    return;
  }

  const rendered = element('div', RENDERED_CONTENT_CLASS);
  // eslint-disable-next-line no-restricted-properties -- renderedHtml is sanitised server-side (markdown-it with raw HTML off, then nh3 allow-list), as for skill instructions
  rendered.innerHTML = html`${raw(renderedHtml)}`;
  if (pattern) {
    const walker = document.createTreeWalker(rendered, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node as Text);
    for (const node of texts) {
      const value = node.nodeValue ?? '';
      if (value.split(pattern).length > 1) node.replaceWith(...markedNodes(value, pattern, values));
    }
  }
  host.replaceChildren(rendered);
}

/** "Raw | Rendered": two toggle buttons, the current one pressed. */
export function createDisplayToggle(
  display: PromptDisplay,
  onChange: (display: PromptDisplay) => void
): HTMLDivElement {
  const group = element(
    'div',
    'pane-display inline-flex shrink-0 rounded-md border border-gray-300 p-0.5 dark:border-gray-600'
  );
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', t('library.pane.display.label'));
  const options: Array<[PromptDisplay, string]> = [
    ['raw', t('library.pane.display.raw')],
    ['rendered', t('library.pane.display.rendered')],
  ];
  for (const [value, label] of options) {
    const option = button(
      `pane-display-${value} min-h-9 rounded px-2.5 text-xs font-medium text-gray-700 hover:bg-gray-100 aria-pressed:bg-gray-900 aria-pressed:text-white dark:text-gray-200 dark:hover:bg-gray-700 dark:aria-pressed:bg-gray-100 dark:aria-pressed:text-gray-900 ${FOCUS_RING}`,
      label
    );
    option.dataset.paneFocus = `display-${value}`;
    option.setAttribute('aria-pressed', String(value === display));
    option.addEventListener('click', () => {
      if (value !== display) onChange(value);
    });
    group.appendChild(option);
  }
  return group;
}

/** Where the Raw / Rendered choice is kept, per browser. */
export const DISPLAY_STORAGE_KEY = 'promptvault.promptDisplay';

export function readStoredDisplay(): PromptDisplay {
  try {
    return localStorage.getItem(DISPLAY_STORAGE_KEY) === 'rendered' ? 'rendered' : 'raw';
  } catch {
    return 'raw';
  }
}

export function storeDisplay(value: PromptDisplay): void {
  try {
    localStorage.setItem(DISPLAY_STORAGE_KEY, value);
  } catch {
    // Storage can be unavailable (private mode); the choice lasts for this page.
  }
}

export interface RenderedLoader {
  /** The cached rendering, `false` after a failure, else `null`. */
  get: (prompt: PromptResponse) => RenderedHtml;
  /** Fetch the rendering; `onResult` receives it, or `false` on failure. */
  request: (prompt: PromptResponse) => void;
  /** Forget a failure so the next request tries again. */
  retry: (prompt: PromptResponse) => void;
  /** Drop the request in flight, for example on a selection change. */
  abort: () => void;
  /** Abort and forget everything. */
  reset: () => void;
}

/**
 * Renderings by prompt and update time, so an edited prompt is rendered
 * again. Only one request is in flight; a newer one aborts it.
 */
export function createRenderedLoader(
  onResult: (prompt: PromptResponse, html: string | false) => void
): RenderedLoader {
  const cache = new Map<string, string>();
  const failures = new Set<string>();
  let controller: AbortController | null = null;
  const key = (prompt: PromptResponse): string => `${prompt.id}@${prompt.updated_at ?? ''}`;
  const abort = (): void => {
    controller?.abort();
    controller = null;
  };

  return {
    get: (prompt) => {
      const id = key(prompt);
      if (failures.has(id)) return false;
      return cache.get(id) ?? null;
    },
    request: (prompt) => {
      const id = key(prompt);
      abort();
      const request = new AbortController();
      controller = request;
      const finish = (result: string | false): void => {
        if (controller === request) controller = null;
        onResult(prompt, result);
      };
      apiGet<{ html: string }>(`/api/prompts/${prompt.id}/rendered`, { signal: request.signal })
        .then(({ html }) => {
          cache.set(id, html);
          finish(html);
        })
        .catch((error: unknown) => {
          if (request.signal.aborted) return;
          if (!(error instanceof APIRequestError)) {
            reportAppIssue('renderPrompt', error, { promptId: String(prompt.id) }, 'warning');
          }
          failures.add(id);
          finish(false);
        });
    },
    retry: (prompt) => {
      failures.delete(key(prompt));
    },
    abort,
    reset: () => {
      abort();
      cache.clear();
      failures.clear();
    },
  };
}
