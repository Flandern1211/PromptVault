/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Desktop-only version history for a skill. Historical content is always
 * read-only: restoring appends a new version and never rewrites the timeline.
 */

import { createModal } from '@components';
import { getCurrentLanguage, t } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import {
  downloadSkillVersionUrl,
  getSkillVersion,
  getSkillVersionFileContent,
  listSkillVersions,
  restoreSkillVersion,
  toSkillApiError,
  updateSkillVersionMessage,
  type SkillDetail,
  type SkillFileEntry,
  type SkillVersionDetail,
  type SkillVersionSummary,
} from './skill-api';
import { formatSkillVersionLabel } from './skill-card';
import { createFileTree } from './skill-file-tree';
import { createFileViewer } from './skill-file-viewer';
import { describeSkillError, formatBytes } from './skill-messages';
import { SKILL_MODAL_CLASS } from './skill-modal';

const BUTTON_BASE =
  'min-h-[44px] md:min-h-0 px-3 py-1.5 text-sm font-medium rounded-lg transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50';
const MUTED = 'text-sm text-ink-2 dark:text-ink';
/** Maximum length of a version change description (server-side limit). */
const MAX_MESSAGE_LENGTH = 2000;

export interface SkillVersionsOptions {
  onRestored?: (updated: SkillDetail) => void;
}

export interface SkillVersionsHandle {
  element: HTMLElement;
  refresh: () => Promise<void>;
}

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

function button(label: string, className: string): HTMLButtonElement {
  const node = element('button', `${BUTTON_BASE} ${className}`, label);
  node.type = 'button';
  return node;
}

function parseTimestamp(value: string | null): Date | null {
  if (!value) return null;
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? `${value}Z` : value;
  const date = new Date(zoned);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value: string | null): string {
  const date = parseTimestamp(value);
  return date
    ? new Intl.DateTimeFormat(getCurrentLanguage() || 'en', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(date)
    : t('skills.versions.unknownDate');
}

function versionLabel(version: SkillVersionSummary): string {
  return formatSkillVersionLabel(version.version_number);
}

function errorMessage(error: unknown): string {
  const apiError = toSkillApiError(error);
  if (apiError.status === 401 || apiError.status === 403) {
    return t('skills.versions.errors.forbidden');
  }
  return describeSkillError(apiError).message;
}

function renderError(target: HTMLElement, message: string, retry?: () => void): void {
  const wrapper = element('div', 'flex flex-wrap items-center gap-3');
  const text = element('p', 'text-sm text-danger dark:text-danger', message);
  text.setAttribute('role', 'alert');
  wrapper.appendChild(text);
  if (retry) {
    const retryButton = button(t('actions.retry'), 'bg-active text-ink hover:bg-active');
    retryButton.addEventListener('click', retry);
    wrapper.appendChild(retryButton);
  }
  target.replaceChildren(wrapper);
}

function renderFileBrowser(skillId: number, detail: SkillVersionDetail): HTMLElement {
  const layout = element('div', 'grid grid-cols-1 gap-4 xl:grid-cols-[minmax(12rem,1fr)_2fr]');
  const viewer = createFileViewer({ showDownload: false });
  const show = (entry: SkillFileEntry): void => {
    const load =
      entry.path === 'SKILL.md'
        ? async () => ({
            path: entry.path,
            size: entry.size,
            is_text: true,
            truncated: false,
            text: detail.skill_md,
          })
        : () => getSkillVersionFileContent(skillId, detail.version_number, entry.path);
    // The viewer only uses the id for its default download link, which is
    // disabled for historical versions.
    void viewer.show(skillId, entry, load);
  };
  const tree = createFileTree(detail.files, {
    onSelect: (path) => {
      const entry = detail.files.find((file) => file.path === path);
      if (entry) show(entry);
    },
  });
  const treeWrapper = element(
    'div',
    'max-h-[60vh] overflow-auto rounded-lg border border-line p-2 dark:border-line-strong'
  );
  treeWrapper.appendChild(tree.element);
  layout.append(treeWrapper, viewer.element);

  const skillMd = detail.files.find((file) => file.path === 'SKILL.md');
  if (skillMd) {
    tree.select(skillMd.path);
    show(skillMd);
  } else {
    viewer.clear();
  }
  return layout;
}

function confirmRestore(
  skillId: number,
  detail: SkillVersionDetail,
  onRestored: (updated: SkillDetail) => void,
  refresh: () => Promise<void>
): void {
  const content = element('div', 'space-y-4');
  content.appendChild(
    element('p', 'text-sm text-ink-2 dark:text-ink', t('skills.versions.restoreConfirm'))
  );
  const status = element('p', 'hidden text-sm text-danger dark:text-danger');
  status.setAttribute('role', 'alert');
  content.appendChild(status);

  const actions = element('div', 'flex justify-end gap-2');
  const cancel = button(t('actions.cancel'), 'bg-active text-ink hover:bg-active');
  const confirm = button(
    t('skills.versions.restore'),
    'bg-accent-solid text-white hover:bg-accent-solid-hover'
  );
  actions.append(cancel, confirm);
  content.appendChild(actions);

  const modal = createModal({
    title: t('skills.versions.restoreTitle', {
      number: formatSkillVersionLabel(detail.version_number),
    }),
    content,
    size: 'md',
    className: SKILL_MODAL_CLASS,
    closeOnBackdrop: false,
    closeOnEscape: false,
    onClose: () => modal.element.remove(),
  });
  cancel.addEventListener('click', () => modal.close());

  confirm.addEventListener('click', () => {
    confirm.disabled = true;
    cancel.disabled = true;
    confirm.textContent = t('skills.versions.restoring');
    status.classList.add('hidden');
    void restoreSkillVersion(skillId, detail.version_number)
      .then((updated) => {
        modal.close();
        showNotification(
          t('skills.versions.restoreSuccess', {
            number: formatSkillVersionLabel(detail.version_number),
          }),
          'success'
        );
        onRestored(updated);
        void refresh();
      })
      .catch((error: unknown) => {
        status.textContent = errorMessage(error);
        status.classList.remove('hidden');
        confirm.disabled = false;
        cancel.disabled = false;
        confirm.textContent = t('skills.versions.restore');
      });
  });

  document.body.appendChild(modal.element);
  modal.open();
}

/** Create the version panel; it hides itself when the skill has no history. */
export function createSkillVersionsPanel(
  skill: SkillDetail,
  options: SkillVersionsOptions = {}
): SkillVersionsHandle {
  const root = element('section', 'skill-versions mt-6 hidden lg:block');
  root.setAttribute('aria-label', t('skills.versions.heading'));
  root.appendChild(
    element('h3', 'mb-2 text-lg font-semibold text-ink dark:text-ink', t('skills.versions.heading'))
  );
  const description = element('p', `mb-4 ${MUTED}`, t('skills.versions.description'));
  root.appendChild(description);

  const layout = element(
    'div',
    'grid items-start gap-4 xl:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)]'
  );
  const timeline = element('div', 'min-w-0');
  const list = element('ol', 'space-y-2');
  const status = element('p', MUTED);
  status.setAttribute('role', 'status');
  timeline.append(list, status);
  const preview = element(
    'section',
    'min-w-0 rounded-lg border border-line bg-surface p-4 dark:border-line-strong dark:bg-surface'
  );
  preview.setAttribute('aria-label', t('skills.versions.previewLabel'));
  layout.append(timeline, preview);
  root.appendChild(layout);

  let versions: SkillVersionSummary[] = [];
  let selectedNumber: number | null = null;
  let requestId = 0;
  // Owners may edit a version's change description; the panel learns this
  // from the loaded version detail (same flag as the restore button).
  let canEditMessages = false;
  let editingNumber: number | null = null;
  let editingDraft = '';

  const setVisible = (visible: boolean): void => {
    root.hidden = !visible;
    root.classList.toggle('lg:block', visible);
    root.classList.toggle('lg:hidden', !visible);
  };

  const renderList = (): void => {
    const currentNumber = skill.current_version_number ?? versions[0]?.version_number;
    list.replaceChildren(
      ...versions.map((version) => {
        const item = element('li', 'version-item min-w-0');
        const selected = version.version_number === selectedNumber;
        const current = version.version_number === currentNumber;
        const entry = button(
          '',
          `w-full border text-start ${selected ? 'border-accent bg-accent-soft dark:border-accent dark:bg-accent-soft' : 'border-line bg-surface hover:bg-active dark:border-line-strong dark:bg-surface dark:hover:bg-active'}`
        );
        entry.dataset.versionNumber = String(version.version_number);
        entry.setAttribute('aria-pressed', String(selected));
        const labels = [versionLabel(version)];
        if (version.semantic_version) labels.push(version.semantic_version);
        if (current) labels.push(t('skills.versions.current'));
        entry.appendChild(element('strong', 'block text-ink dark:text-ink', labels.join(' · ')));
        entry.appendChild(
          element('p', `mt-1 block ${MUTED}`, version.message || t('skills.versions.noMessage'))
        );
        const meta = [
          t('skills.versions.author', { author: version.author }),
          formatDate(version.created_at),
          t('skills.detail.files', { count: version.file_count }),
          t('skills.detail.totalSize', { size: formatBytes(version.total_bytes) }),
        ].join(' · ');
        entry.appendChild(
          element('span', `mt-1 block text-xs text-muted-ink dark:text-muted-ink`, meta)
        );
        entry.addEventListener('click', () => void selectVersion(version.version_number));
        item.appendChild(entry);
        if (canEditMessages) {
          item.appendChild(
            editingNumber === version.version_number
              ? renderMessageEditor(version)
              : renderMessageEditButton(version)
          );
        }
        return item;
      })
    );
  };

  const renderMessageEditButton = (version: SkillVersionSummary): HTMLElement => {
    const wrapper = element('div', 'mt-1 flex justify-end');
    const edit = button(
      t('skills.versions.editMessage'),
      'text-sm font-medium text-accent underline underline-offset-2 hover:opacity-80'
    );
    edit.dataset.editMessage = String(version.version_number);
    edit.addEventListener('click', () => {
      editingNumber = version.version_number;
      editingDraft = version.message ?? '';
      renderList();
    });
    wrapper.appendChild(edit);
    return wrapper;
  };

  const renderMessageEditor = (version: SkillVersionSummary): HTMLElement => {
    const wrapper = element('div', 'mt-2 space-y-2');
    const label = element('label', `block text-sm ${MUTED}`, t('skills.versions.editMessage'));
    const inputId = `skill-version-message-${version.version_number}`;
    label.htmlFor = inputId;
    const textarea = element(
      'textarea',
      'w-full rounded-lg border border-line bg-surface p-2 text-sm text-ink dark:border-line-strong dark:bg-surface dark:text-ink'
    );
    textarea.id = inputId;
    textarea.rows = 2;
    textarea.maxLength = MAX_MESSAGE_LENGTH;
    textarea.value = editingDraft;
    textarea.addEventListener('input', () => {
      editingDraft = textarea.value;
    });

    const status = element('p', 'hidden text-sm text-danger dark:text-danger');
    status.setAttribute('role', 'alert');
    const actions = element('div', 'flex flex-wrap gap-2');
    const save = button(
      t('actions.save'),
      'bg-accent-solid text-white hover:bg-accent-solid-hover'
    );
    const cancel = button(t('actions.cancel'), 'bg-active text-ink hover:bg-active');
    actions.append(save, cancel);

    const close = (): void => {
      editingNumber = null;
      editingDraft = '';
      renderList();
    };
    cancel.addEventListener('click', close);

    save.addEventListener('click', () => {
      save.disabled = true;
      cancel.disabled = true;
      status.classList.add('hidden');
      void updateSkillVersionMessage(skill.id, version.version_number, editingDraft)
        .then(async (updated) => {
          showNotification(t('skills.versions.messageSaved'), 'success');
          editingNumber = null;
          editingDraft = '';
          // Reload the history so the list shows what the server stored, and
          // refresh the preview of the version that is still open.
          await reloadVersions();
          if (selectedNumber === updated.version_number) {
            await selectVersion(updated.version_number);
          }
        })
        .catch((error: unknown) => {
          status.textContent = errorMessage(error);
          status.classList.remove('hidden');
          save.disabled = false;
          cancel.disabled = false;
        });
    });

    wrapper.append(label, textarea, status, actions);
    return wrapper;
  };

  const renderPreview = (detail: SkillVersionDetail): void => {
    const heading = element('div', 'mb-3 flex flex-wrap items-start justify-between gap-3');
    const title = element('div', 'min-w-0');
    title.appendChild(element('h4', 'font-semibold text-ink dark:text-ink', versionLabel(detail)));
    title.appendChild(
      element('p', `mt-1 ${MUTED}`, [detail.author, formatDate(detail.created_at)].join(' · '))
    );
    if (detail.message) {
      title.appendChild(element('p', `mt-1 ${MUTED} version-message`, detail.message));
    }
    heading.appendChild(title);

    const actions = element('div', 'flex flex-wrap gap-2');
    const download = element('a', `${BUTTON_BASE} bg-active text-ink no-underline hover:bg-active`);
    download.href = downloadSkillVersionUrl(skill.id, detail.version_number);
    download.setAttribute('download', '');
    download.setAttribute(
      'aria-label',
      t('skills.versions.downloadAria', { number: formatSkillVersionLabel(detail.version_number) })
    );
    download.textContent = t('skills.versions.download');
    actions.appendChild(download);
    if (detail.can_restore) {
      const restore = button(
        t('skills.versions.restore'),
        'bg-accent-solid text-white hover:bg-accent-solid-hover'
      );
      restore.addEventListener('click', () =>
        confirmRestore(skill.id, detail, options.onRestored ?? (() => undefined), refresh)
      );
      actions.appendChild(restore);
    }
    heading.appendChild(actions);
    preview.replaceChildren(heading, renderFileBrowser(skill.id, detail));
  };

  const selectVersion = async (versionNumber: number): Promise<void> => {
    selectedNumber = versionNumber;
    if (editingNumber !== null && editingNumber !== versionNumber) {
      // Leaving the edited version closes its editor.
      editingNumber = null;
      editingDraft = '';
    }
    renderList();
    const currentRequest = ++requestId;
    const loading = element('p', MUTED, t('skills.versions.previewLoading'));
    loading.setAttribute('role', 'status');
    preview.replaceChildren(loading);
    try {
      const detail = await getSkillVersion(skill.id, versionNumber);
      if (currentRequest !== requestId) return;
      const editable = detail.can_restore;
      renderPreview(detail);
      if (editable !== canEditMessages) {
        canEditMessages = editable;
        renderList();
      }
    } catch (error) {
      if (currentRequest !== requestId) return;
      const retry = button(t('actions.retry'), 'bg-active text-ink hover:bg-active');
      retry.addEventListener('click', () => void selectVersion(versionNumber));
      const wrapper = element('div', 'space-y-3');
      const message = element('p', 'text-sm text-danger dark:text-danger', errorMessage(error));
      message.setAttribute('role', 'alert');
      wrapper.append(message, retry);
      preview.replaceChildren(wrapper);
    }
  };

  const refresh = async (): Promise<void> => {
    const currentRequest = ++requestId;
    timeline.replaceChildren(list, status);
    status.textContent = t('skills.versions.loading');
    list.replaceChildren();
    try {
      versions = await listSkillVersions(skill.id);
      if (currentRequest !== requestId) return;
      if (versions.length === 0) {
        setVisible(false);
        status.textContent = '';
        preview.replaceChildren();
        return;
      }
      setVisible(true);
      status.textContent = '';
      selectedNumber = versions[0]?.version_number ?? null;
      renderList();
      if (selectedNumber !== null) await selectVersion(selectedNumber);
    } catch (error) {
      if (currentRequest !== requestId) return;
      setVisible(true);
      renderError(timeline, errorMessage(error), () => void refresh());
    }
  };

  // Reload the history without changing which version is open, so an edited
  // description shows up in the list right away.
  const reloadVersions = async (): Promise<void> => {
    const currentRequest = ++requestId;
    try {
      const updated = await listSkillVersions(skill.id);
      if (currentRequest !== requestId) return;
      versions = updated;
      renderList();
    } catch {
      // Keep the list as it is; the preview still shows the old description.
    }
  };

  void refresh();
  return { element: root, refresh };
}
