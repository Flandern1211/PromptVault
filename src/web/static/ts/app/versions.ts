/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { TranslationKey } from '@/types/i18n';
import { APIRequestError, apiGet, apiPostForm } from '@/utils/api';
import { getCurrentLanguage, t } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import {
  initializeVersionListKeyboardNavigation,
  syncVersionListRovingTabindex,
} from './keyboard-nav';
import { isWideLayout, parseTimestamp } from './list-row';
import { guardOnlineOnly, reportAppIssue } from './shared';
import type {
  VersionDetail,
  VersionDiffResponse,
  VersionHistoryResponse,
  VersionSummary,
} from '@/types/api/responses';

const CONTROL =
  'min-h-11 rounded-md border border-gray-300 px-3 text-sm font-medium hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700';
const MUTED = 'text-sm text-gray-600 dark:text-gray-300';
const DIFF_TEXT = 'block whitespace-pre-wrap [overflow-wrap:anywhere] px-3 py-1 font-mono text-sm';
const DIFF_OLD = 'bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-200';
const DIFF_NEW = 'bg-green-50 text-green-900 dark:bg-green-950 dark:text-green-200';

interface HistoryOptions {
  promptId: number;
  canEdit: boolean;
  versionId: string;
  signal: AbortSignal;
  onSelect: (id: string, replace?: boolean) => void;
  onRestored: () => void;
}

const FIELD_LABELS: Record<string, TranslationKey> = {
  title: 'form.title',
  prompt: 'version.promptTab',
  note: 'form.note',
  category: 'form.category',
  tags: 'form.tags',
  semantic_version: 'version.versionLabel',
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function control(label: string, action: () => void, className = CONTROL): HTMLButtonElement {
  const button = element('button', className, label);
  button.type = 'button';
  button.addEventListener('click', action);
  return button;
}

function formatDate(timestamp: string): string {
  return (
    parseTimestamp(timestamp)?.toLocaleString(getCurrentLanguage(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }) ?? t('version.unknownDate')
  );
}

function versionLabel(version: VersionSummary): string {
  return t('version.number', { number: version.version_number });
}

function renderDiff(diff: VersionDiffResponse): HTMLElement {
  const result = element('div', 'space-y-3');
  for (const [field, change] of Object.entries(diff.changes)) {
    if (JSON.stringify(change.old) === JSON.stringify(change.new)) continue;
    const label = FIELD_LABELS[field];
    const section = element(
      'section',
      'overflow-hidden rounded-md border border-gray-200 dark:border-gray-700'
    );
    section.append(element('h4', 'px-3 py-2 text-sm font-semibold', label ? t(label) : field));
    for (const [value, tag, prefix, style] of [
      [change.old, 'del', '−', DIFF_OLD],
      [change.new, 'ins', '+', DIFF_NEW],
    ] as const) {
      if (value === null || value === undefined) continue;
      const line = element(tag, `${DIFF_TEXT} ${style} no-underline`);
      const marker = element('span', 'select-none', `${prefix} `);
      marker.setAttribute('aria-hidden', 'true');
      line.append(
        element('span', 'sr-only', t(tag === 'del' ? 'version.diffOld' : 'version.diffNew')),
        marker
      );
      if (change.diff?.length) {
        const excluded = tag === 'del' ? 'insert' : 'delete';
        for (const operation of change.diff) {
          if (operation.op === excluded) continue;
          line.append(
            element('span', operation.op === 'equal' ? '' : 'font-bold underline', operation.text)
          );
        }
      } else {
        line.append(Array.isArray(value) ? value.join(', ') : value);
      }
      section.append(line);
    }
    result.append(section);
  }
  if (!result.childElementCount) result.append(element('p', MUTED, t('version.noChanges')));
  return result;
}

export function createHistoryView(options: HistoryOptions): HTMLElement {
  const { promptId, canEdit, signal, onSelect, onRestored } = options;
  const endpoint = `/api/prompts/${promptId}/versions`;
  const view = element('div', 'grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]');
  const timeline = element('section', 'min-w-0');
  timeline.setAttribute('aria-label', t('version.historyAriaLabel'));
  const list = element('ol', 'space-y-2 border-s-2 border-gray-300 ps-3 dark:border-gray-600');
  const status = element('p', MUTED);
  status.setAttribute('role', 'status');
  const more = control(t('version.loadOlder'), () => void loadPage(page + 1), `${CONTROL} mt-3`);
  more.hidden = true;
  timeline.append(list, status, more);
  initializeVersionListKeyboardNavigation(list);
  const panel = element(
    'section',
    'min-w-0 space-y-3 rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800'
  );
  panel.setAttribute('aria-label', t('version.diffLabel'));
  panel.hidden = true;
  view.append(timeline, panel);

  let versions: VersionSummary[] = [];
  let selected: VersionSummary | undefined;
  let addressedVersion = options.versionId;
  let page = 0;
  let loading = false;
  let pageRequest = 0;
  let restoring = false;

  function renderTimeline(): void {
    // Show an older linked snapshot even before its timeline page is loaded.
    const visible = [...versions];
    if (selected && !visible.some((version) => version.version_id === selected?.version_id)) {
      visible.push(selected);
    }
    list.replaceChildren(
      ...visible.map((version) => {
        const row = element(
          'li',
          "relative before:absolute before:start-[-18px] before:top-4 before:size-2.5 before:rounded-full before:bg-gray-500 before:content-['']"
        );
        const isSelected = version.version_id === selected?.version_id;
        const entry = control(
          '',
          () => select(version, true),
          `${CONTROL} w-full border-transparent bg-white py-2 text-start [overflow-wrap:anywhere] aria-pressed:border-blue-700 aria-pressed:bg-blue-50 dark:bg-gray-800 dark:aria-pressed:border-blue-400 dark:aria-pressed:bg-blue-950`
        );
        entry.classList.add('version-item');
        entry.dataset.versionId = version.version_id;
        entry.dataset.navLabel = version.message;
        entry.setAttribute('aria-pressed', String(isSelected));
        const labels = [versionLabel(version)];
        if (version.version_id === versions[0]?.version_id) labels.push(t('version.current'));
        if (isSelected) labels.push(t('version.selected'));
        const time = element('time', MUTED, formatDate(version.timestamp));
        time.dateTime = version.timestamp;
        entry.append(
          element('strong', 'block', labels.join(' · ')),
          time,
          element('span', `block ${MUTED}`, version.author),
          element('span', 'block', version.message)
        );
        row.append(entry);
        return row;
      })
    );
    syncVersionListRovingTabindex(list);
  }

  function focusVersion(version: VersionSummary | undefined): void {
    Array.from(list.querySelectorAll('button'))
      .find((button) => button.dataset.versionId === version?.version_id)
      ?.focus({ preventScroll: true });
  }

  function select(version: VersionSummary, fromClick = false): void {
    if (restoring) return;
    selected = version;
    const heading = element(
      'h3',
      'scroll-mt-20 text-lg font-semibold',
      t('version.changesIn', { number: version.version_number })
    );
    heading.tabIndex = -1;
    const comparison = element('div', 'space-y-2');
    comparison.setAttribute('aria-live', 'polite');
    const details = element('details');
    details.append(
      element(
        'summary',
        'min-h-11 cursor-pointer py-3 text-sm text-blue-700 dark:text-blue-300',
        t('version.details')
      ),
      element('code', '[overflow-wrap:anywhere] text-sm', version.version_id)
    );
    if (version.semantic_version) {
      const semantic = element('p', MUTED);
      semantic.append(
        t('version.versionLabel'),
        ' ',
        element('code', '', version.semantic_version)
      );
      details.append(semantic);
    }
    panel.hidden = false;
    panel.replaceChildren(heading, comparison, details);
    if (canEdit && version.version_id !== versions[0]?.version_id) {
      panel.append(createRestore(version));
    }
    renderTimeline();
    if (fromClick) {
      onSelect(version.version_id);
      if (isWideLayout()) focusVersion(version);
      else {
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: 'start' });
      }
    }
    void loadDiff(version, comparison);
  }

  async function loadDiff(version: VersionSummary, comparison: HTMLElement): Promise<void> {
    comparison.replaceChildren(element('p', MUTED, t('messages.loading')));
    try {
      const current = versions[0];
      const other =
        version.parents[0] ??
        (current?.version_id === version.version_id
          ? versions[1]?.version_id
          : current?.version_id);
      if (!other) {
        const snapshot = await apiGet<VersionDetail>(
          `${endpoint}/${encodeURIComponent(version.version_id)}`,
          { signal }
        );
        comparison.replaceChildren(
          element('p', MUTED, t('version.firstSnapshot')),
          element('pre', DIFF_TEXT, snapshot.data.prompt)
        );
        return;
      }

      const params = new URLSearchParams({ v1: other, v2: version.version_id });
      const diff = await apiGet<VersionDiffResponse>(`${endpoint}/compare?${params}`, { signal });
      const label = versions.find((candidate) => candidate.version_id === other);
      comparison.replaceChildren(
        element(
          'p',
          MUTED,
          label
            ? t('version.comparedWith', { number: label.version_number })
            : t('version.comparedWithPrevious')
        ),
        renderDiff(diff)
      );
    } catch (error) {
      if (signal.aborted || selected?.version_id !== version.version_id) return;
      reportAppIssue('loadHistoryDiff', error, { promptId }, 'warning');
      comparison.replaceChildren(
        element('p', MUTED, t('version.diffError')),
        control(t('actions.retry'), () => void loadDiff(version, comparison))
      );
    }
  }

  function createRestore(version: VersionSummary): HTMLElement {
    const region = element('div', 'space-y-3');
    const confirmation = element(
      'section',
      'space-y-2 rounded-md border border-blue-200 bg-blue-50 p-3 dark:border-blue-800 dark:bg-blue-950'
    );
    const heading = element(
      'h4',
      'font-semibold',
      t('version.restoreQuestion', { number: version.version_number })
    );
    heading.tabIndex = -1;
    const restore = control(t('version.restore'), () => {
      restore.setAttribute('aria-expanded', 'true');
      confirmation.hidden = false;
      heading.focus();
    });
    restore.setAttribute('aria-expanded', 'false');
    confirmation.hidden = true;
    const controls = element('div', 'flex flex-wrap gap-2');
    const confirm = control(
      t('version.restoreNumber', { number: version.version_number }),
      () => void performRestore(),
      'min-h-11 rounded-md bg-blue-700 px-3 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50'
    );
    const cancel = control(t('actions.cancel'), () => {
      confirmation.hidden = true;
      restore.setAttribute('aria-expanded', 'false');
      restore.focus();
    });
    const errorMessage = element('p', MUTED);
    errorMessage.setAttribute('role', 'alert');

    async function performRestore(): Promise<void> {
      if (restoring || !guardOnlineOnly()) return;
      restoring = true;
      confirm.disabled = cancel.disabled = true;
      errorMessage.textContent = '';
      const form = new FormData();
      form.set('commit_message', t('version.restoredFrom', { number: version.version_number }));
      try {
        const result = await apiPostForm<{ new_version_id: string }>(
          `${endpoint}/${encodeURIComponent(version.version_id)}/revert`,
          form
        );
        if (!signal.aborted) {
          onSelect(result.new_version_id);
          addressedVersion = result.new_version_id;
          void loadPage(1, true);
          showNotification(t('version.revertSuccess'), 'success');
        }
        onRestored();
      } catch (error) {
        reportAppIssue('restoreHistoryVersion', error, { promptId, versionId: version.version_id });
        errorMessage.textContent = t('version.revertError');
      } finally {
        restoring = false;
        confirm.disabled = cancel.disabled = false;
      }
    }

    confirmation.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (!cancel.disabled) cancel.click();
    });
    controls.append(confirm, cancel);
    confirmation.append(
      heading,
      element('p', MUTED, t('version.savedOn', { date: formatDate(version.timestamp) })),
      element('p', MUTED, t('version.revertWarning')),
      controls,
      errorMessage
    );
    region.append(restore, confirmation);
    return region;
  }

  async function loadPage(next: number, afterRestore = false): Promise<void> {
    if (loading && !afterRestore) return;
    const request = ++pageRequest;
    loading = more.disabled = true;
    status.replaceChildren(element('span', '', t('messages.loading')));
    try {
      const data = await apiGet<VersionHistoryResponse>(`${endpoint}?page=${next}`, { signal });
      if (signal.aborted || request !== pageRequest) return;
      if (next === 1) versions = [];
      const loaded = new Set(versions.map((version) => version.version_id));
      versions.push(...data.items.filter((version) => !loaded.has(version.version_id)));
      page = data.page;
      more.hidden = !data.has_next;
      status.textContent = versions.length ? '' : t('version.noVersions');
      if (next !== 1) {
        renderTimeline();
        focusVersion(data.items.find((version) => !loaded.has(version.version_id)));
        return;
      }

      const id = addressedVersion;
      let target = id ? versions.find((version) => version.version_id === id) : versions[0];
      if (id && !target) {
        try {
          target = await apiGet<VersionDetail>(`${endpoint}/${encodeURIComponent(id)}`, { signal });
        } catch (error) {
          if (!(error instanceof APIRequestError) || error.status !== 404) throw error;
          status.textContent = t('version.notFound');
        }
      }
      if (signal.aborted || request !== pageRequest) return;
      if (target) {
        select(target);
        if (!id) onSelect(target.version_id, true);
        if (afterRestore) focusVersion(target);
      } else {
        selected = undefined;
        renderTimeline();
      }
    } catch (error) {
      if (signal.aborted || request !== pageRequest) return;
      reportAppIssue('loadVersionHistory', error, { promptId }, 'warning');
      const retry = control(t('actions.retry'), () => void loadPage(next, afterRestore));
      status.replaceChildren(element('span', 'me-2', t('version.historyError')), retry);
    } finally {
      if (request === pageRequest) loading = more.disabled = false;
    }
  }

  void loadPage(1);
  return view;
}
