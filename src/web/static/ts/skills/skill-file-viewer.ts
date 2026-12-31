/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Read-only viewer for one stored skill file (011-skill-packages, FR-016/017).
 *
 * Markdown files default to a rendered preview (raw HTML is never parsed — see
 * skill-markdown.ts); every other text file shows source in a <pre> through
 * textContent. Both modes offer 预览/源码 switching, copy and download (except
 * historical snapshots where only whole-version zip download exists). Binary
 * files show size and a download link instead. Nothing here edits a file.
 */

import { t } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import {
  getSkillFileContent,
  skillRawFileUrl,
  toSkillApiError,
  type SkillFileContent,
  type SkillFileEntry,
} from './skill-api';
import { createSkillIcon } from './skill-icons';
import { renderMarkdownFragment } from './skill-markdown';
import { describeSkillError, formatBytes } from './skill-messages';

export interface FileViewerHandle {
  element: HTMLElement;
  /** Show a file of the given skill. Resolves once it has rendered. */
  show: (
    skillId: number,
    entry: SkillFileEntry,
    load?: () => Promise<SkillFileContent>
  ) => Promise<void>;
  /** Return to the "select a file" state. */
  clear: () => void;
}

export interface FileViewerOptions {
  /** Historical versions have no per-file raw download endpoint. */
  showDownload?: boolean;
  /** Class suffix placed on the root section (layout hook for the caller). */
  className?: string;
}

function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

export function createFileViewer(options: FileViewerOptions = {}): FileViewerHandle {
  const root = document.createElement('section');
  root.className =
    `skill-file-viewer flex min-h-0 min-w-0 flex-1 flex-col bg-surface ${options.className ?? ''}`.trim();
  root.setAttribute('aria-label', t('skills.viewer.region'));
  root.setAttribute('aria-live', 'polite');

  let requestId = 0;
  let currentSkillId = 0;
  let currentEntry: SkillFileEntry | null = null;
  let currentLoad: (() => Promise<SkillFileContent>) | null = null;
  let mode: 'preview' | 'source' = 'source';
  let lastContent: SkillFileContent | null = null;

  const setBody = (...nodes: Node[]): void => {
    const scroller = root.querySelector<HTMLElement>('.viewer-scroll');
    if (scroller) scroller.replaceChildren(...nodes);
  };

  const message = (text: string, tone: 'info' | 'error' = 'info'): HTMLParagraphElement => {
    const p = document.createElement('p');
    p.className =
      tone === 'error'
        ? 'm-4 text-sm text-danger dark:text-danger'
        : 'm-4 text-sm text-muted-ink dark:text-muted-ink';
    p.textContent = text;
    return p;
  };

  const defaultModeFor = (entry: SkillFileEntry): 'preview' | 'source' =>
    isMarkdownPath(entry.path) ? 'preview' : 'source';

  const paintToolbar = (): void => {
    const entry = currentEntry;
    const toolbar = root.querySelector<HTMLElement>('.viewer-toolbar');
    if (!toolbar || !entry) {
      if (toolbar) toolbar.replaceChildren();
      return;
    }
    toolbar.replaceChildren();

    const left = document.createElement('div');
    left.className = 'flex min-w-0 items-center gap-3 overflow-hidden';
    const name = document.createElement('span');
    name.className = 'viewer-name truncate font-mono text-xs font-medium text-ink-2 dark:text-ink';
    name.textContent = entry.path;
    name.title = entry.path;
    const size = document.createElement('span');
    size.className = 'viewer-size shrink-0 text-xs text-muted-ink dark:text-muted-ink';
    size.textContent = t('skills.viewer.size', { size: formatBytes(entry.size) });
    left.append(name, size);

    const tools = document.createElement('div');
    tools.className = 'flex shrink-0 flex-wrap items-center gap-1.5';

    if (entry.is_text && isMarkdownPath(entry.path)) {
      const seg = document.createElement('div');
      seg.className =
        'inline-flex overflow-hidden rounded-control border border-line-strong dark:border-line-strong';
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', t('skills.viewer.displayMode'));
      const modes: Array<'preview' | 'source'> = ['preview', 'source'];
      for (const m of modes) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          m === mode
            ? 'viewer-mode-btn h-7 bg-raised px-2.5 text-xs font-medium text-ink dark:text-ink'
            : 'viewer-mode-btn h-7 bg-surface px-2.5 text-xs text-muted-ink hover:bg-raised dark:text-muted-ink';
        btn.dataset.mode = m;
        btn.setAttribute('aria-pressed', String(m === mode));
        btn.textContent = t(m === 'preview' ? 'skills.viewer.preview' : 'skills.viewer.source');
        btn.addEventListener('click', () => {
          if (mode === m) return;
          mode = m;
          paintToolbar();
          if (lastContent) renderContent(lastContent);
        });
        seg.appendChild(btn);
      }
      tools.appendChild(seg);
    }

    if (entry.is_text) {
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className =
        'viewer-copy inline-flex h-7 items-center gap-1 rounded-control px-2 text-xs text-muted-ink hover:bg-raised hover:text-ink dark:text-muted-ink dark:hover:text-ink';
      copy.setAttribute('aria-label', t('skills.viewer.copy'));
      copy.title = t('skills.viewer.copy');
      copy.append(
        createSkillIcon('copy', 'h-3.5 w-3.5'),
        document.createTextNode(t('skills.viewer.copy'))
      );
      copy.addEventListener('click', () => {
        const text = lastContent?.text ?? '';
        if (!text) return;
        void navigator.clipboard
          ?.writeText(text)
          .then(() => showNotification(t('skills.viewer.copied'), 'success'))
          .catch(() => undefined);
      });
      tools.appendChild(copy);
    }

    if (options.showDownload !== false) {
      const link = document.createElement('a');
      link.className =
        'viewer-download inline-flex h-7 shrink-0 items-center gap-1 rounded-control border border-line-strong bg-surface px-2 text-xs font-medium text-ink hover:bg-raised dark:border-line-strong dark:bg-surface dark:text-ink';
      link.href = skillRawFileUrl(currentSkillId, entry.path);
      // Name the file here as well as in the server's Content-Disposition:
      // a browser that ignores `filename*` would otherwise save it as "raw".
      const fileName = entry.path.split('/').pop() ?? entry.path;
      link.setAttribute('download', fileName);
      link.title = t('skills.viewer.download');
      link.setAttribute('aria-label', t('skills.viewer.download'));
      link.append(
        createSkillIcon('download', 'h-3.5 w-3.5'),
        document.createTextNode(t('skills.viewer.download'))
      );
      tools.appendChild(link);
    }

    toolbar.append(left, tools);
  };

  const renderContent = (content: SkillFileContent): void => {
    lastContent = content;
    const nodes: Node[] = [];
    if (content.truncated) {
      const notice = document.createElement('p');
      notice.className =
        'viewer-truncated mx-4 mt-3 rounded-control bg-warning-soft px-3 py-1.5 text-xs text-warning dark:text-warning';
      notice.textContent = t('skills.viewer.truncated');
      nodes.push(notice);
    }

    if (mode === 'preview' && isMarkdownPath(content.path)) {
      const body = document.createElement('div');
      // Server uses this class name for sanitised markdown typography; here the
      // fragment is built from text nodes only (see skill-markdown.ts).
      // `.skill-instructions` carries the shared Markdown typography (light and
      // dark) for every rendered document, here and in the overview excerpt.
      body.className =
        'skill-instructions viewer-text viewer-markdown max-w-none px-6 py-5 text-base text-ink-2 dark:text-ink-2';
      body.appendChild(renderMarkdownFragment(content.text ?? ''));
      nodes.push(body);
    } else {
      const pre = document.createElement('pre');
      pre.className =
        'viewer-text viewer-source m-0 p-4 font-mono text-[12.5px] leading-relaxed text-ink dark:text-ink whitespace-pre-wrap break-words';
      pre.tabIndex = 0;
      pre.textContent = content.text ?? '';
      nodes.push(pre);
    }
    setBody(...nodes);
  };

  const clear = (): void => {
    requestId += 1;
    currentEntry = null;
    currentLoad = null;
    lastContent = null;
    root.replaceChildren();
    const toolbar = document.createElement('div');
    toolbar.className =
      'viewer-toolbar flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2 dark:border-line';
    const scroller = document.createElement('div');
    scroller.className = 'viewer-scroll min-h-0 flex-1 overflow-y-auto';
    // A scrollable region must be reachable by keyboard (WCAG 2.1 AA). It is a
    // group (not a second landmark) so it does not duplicate the section's name.
    scroller.tabIndex = 0;
    scroller.setAttribute('role', 'group');
    scroller.setAttribute('aria-label', t('skills.viewer.region'));
    root.append(toolbar, scroller);
    setBody(message(t('skills.viewer.empty')));
  };

  const show = async (
    skillId: number,
    entry: SkillFileEntry,
    load: () => Promise<SkillFileContent> = () => getSkillFileContent(skillId, entry.path)
  ): Promise<void> => {
    requestId += 1;
    const current = requestId;
    currentSkillId = skillId;
    currentEntry = entry;
    currentLoad = load;
    mode = defaultModeFor(entry);
    lastContent = null;
    setBody();
    paintToolbar();

    if (!entry.is_text) {
      const box = document.createElement('div');
      box.className = 'flex flex-col items-center justify-center gap-2 p-8 text-center';
      const title = document.createElement('p');
      title.className = 'text-sm font-medium text-ink dark:text-ink';
      title.textContent = t('skills.viewer.binary');
      const desc = document.createElement('p');
      desc.className = 'text-xs text-muted-ink dark:text-muted-ink';
      desc.textContent = t('skills.viewer.binaryHint');
      box.append(title, desc);
      setBody(box);
      return;
    }

    setBody(message(t('skills.viewer.loading')));
    try {
      const content = await load();
      if (current !== requestId) return; // a newer selection replaced this one
      renderContent(content);
    } catch (error) {
      if (current !== requestId) return;
      const text = describeSkillError(toSkillApiError(error)).message || t('skills.viewer.error');
      const wrapper = document.createElement('div');
      wrapper.className = 'p-4';
      const err = message(text, 'error');
      err.className = 'text-sm text-danger dark:text-danger';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className =
        'mt-3 rounded-control border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-raised dark:border-line-strong dark:bg-surface dark:text-ink';
      retry.textContent = t('actions.retry');
      retry.addEventListener('click', () => {
        if (currentLoad && currentEntry) {
          void show(currentSkillId, currentEntry, currentLoad);
        }
      });
      wrapper.append(err, retry);
      setBody(wrapper);
    }
  };

  clear();
  return { element: root, show, clear };
}
