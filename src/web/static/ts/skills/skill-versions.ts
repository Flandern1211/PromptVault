/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Version history panel for a skill, rendered inside the "版本历史" tab.
 * Master-detail layout: one version list on the left, the selected version's
 * detail on the right. Historical content is read-only; restoring appends a
 * new version and never rewrites the timeline.
 */

import { createModal } from '@components';
import { t } from '@/utils/i18n';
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
import { createSkillIcon } from './skill-icons';
import { describeSkillError, formatBytes } from './skill-messages';
import { formatSkillTimestamp } from './skill-time';
import { SKILL_MODAL_CLASS } from './skill-modal';

const BUTTON_BASE =
  'inline-flex min-h-[32px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-control px-3 py-1.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50';
const SECONDARY_BTN =
  'border border-line-strong bg-surface text-ink hover:bg-raised dark:border-line-strong dark:bg-surface dark:text-ink dark:hover:bg-raised';
const PRIMARY_BTN = 'bg-accent-solid text-white hover:bg-accent-solid-hover';
const MAX_MESSAGE_LENGTH = 2000;

export interface SkillVersionsOptions {
  onRestored?: (updated: SkillDetail) => void;
  /** Already-fetched version list to render immediately without a second list request. */
  initialVersions?: SkillVersionSummary[];
  onVersionsChange?: (versions: SkillVersionSummary[], currentNumber: number | null) => void;
  onSelectionChange?: (versionNumber: number | null, isCurrent: boolean) => void;
}

export interface SkillVersionsHandle {
  element: HTMLElement;
  refresh: () => Promise<void>;
  selectVersion: (versionNumber: number) => Promise<void>;
  setFilter: (query: string) => void;
  dispose: () => void;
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

function iconButton(
  label: string,
  iconName: 'download' | 'edit',
  className = ''
): HTMLButtonElement {
  const node = element(
    'button',
    `icon-mini inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-control border-0 bg-transparent p-0 text-muted-ink hover:bg-raised hover:text-ink dark:text-muted-ink dark:hover:bg-raised dark:hover:text-ink ${className}`.trim()
  );
  node.type = 'button';
  node.title = label;
  node.setAttribute('aria-label', label);
  node.appendChild(createSkillIcon(iconName, 'h-3.5 w-3.5'));
  return node;
}

function versionLabel(version: Pick<SkillVersionSummary, 'version_number'>): string {
  return formatSkillVersionLabel(version.version_number);
}

function errorMessage(error: unknown): string {
  const apiError = toSkillApiError(error);
  if (apiError.status === 401 || apiError.status === 403) {
    return t('skills.versions.errors.forbidden');
  }
  return describeSkillError(apiError).message;
}

function pill(text: string, tone: 'current' | 'history'): HTMLSpanElement {
  const cls =
    tone === 'current'
      ? 'version-pill inline-flex shrink-0 items-center whitespace-nowrap rounded-control border border-accent/30 bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent dark:border-accent/30 dark:text-accent'
      : 'version-pill inline-flex shrink-0 items-center whitespace-nowrap rounded-control bg-raised px-1.5 py-0.5 text-xs font-medium text-muted-ink dark:bg-raised dark:text-muted-ink';
  return element('span', cls, text);
}

function renderFileBrowser(skillId: number, detail: SkillVersionDetail): HTMLElement {
  const layout = element('div', 'flex h-full min-h-0 flex-col md:flex-row');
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
    'w-full shrink-0 overflow-auto border-b border-line bg-surface p-1.5 md:w-52 md:border-b-0 md:border-r dark:border-line dark:bg-surface'
  );
  treeWrapper.appendChild(tree.element);
  layout.append(treeWrapper, viewer.element);

  const skillMd = detail.files.find((file) => file.path === 'SKILL.md');
  const first = skillMd ?? detail.files[0];
  if (first) {
    tree.select(first.path);
    show(first);
  } else {
    viewer.clear();
  }
  return layout;
}

function confirmRestore(options: {
  skillId: number;
  detail: SkillVersionDetail;
  versions: SkillVersionSummary[];
  canRestore: boolean;
  onRestored: (updated: SkillDetail) => void;
  onDone: (newVersionNumber: number | null) => Promise<void>;
}): void {
  const { skillId, detail } = options;
  const label = versionLabel(detail);
  const labels = options.versions.map((v) => v.version_number);
  const nextLabel = formatSkillVersionLabel(Math.max(detail.version_number, ...labels, 0) + 1);

  const content = element('div', 'space-y-4');
  const desc = element(
    'p',
    'text-sm text-ink-2 dark:text-ink-2',
    t('skills.versions.restoreConfirmDetail', {
      number: label,
      next: nextLabel,
      count: detail.file_count,
      interpolation: { escapeValue: false },
    })
  );
  content.appendChild(desc);

  const field = element('div');
  const labelEl = element('label', 'mb-1.5 block text-xs font-medium text-ink-2 dark:text-ink-2');
  labelEl.textContent = t('skills.versions.restoreMessageLabel');
  const textarea = element(
    'textarea',
    'w-full rounded-control border border-line-strong bg-surface p-2.5 text-sm text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:border-line-strong dark:bg-surface dark:text-ink'
  );
  const inputId = `skill-restore-message-${Math.random().toString(36).slice(2, 8)}`;
  textarea.id = inputId;
  labelEl.htmlFor = inputId;
  textarea.rows = 3;
  textarea.maxLength = MAX_MESSAGE_LENGTH;
  textarea.placeholder = t('skills.versions.restoreMessagePlaceholder');
  field.append(labelEl, textarea);
  content.appendChild(field);

  const status = element('p', 'hidden text-xs text-danger dark:text-danger');
  status.setAttribute('role', 'alert');
  content.appendChild(status);

  const actions = element('div', 'flex justify-end gap-2');
  const cancel = button(t('actions.cancel'), SECONDARY_BTN);
  const confirm = button(
    t('skills.versions.restoreTo', { number: label }),
    `version-restore-confirm ${PRIMARY_BTN}`
  );
  confirm.disabled = !options.canRestore;
  if (!options.canRestore) {
    status.textContent = t('skills.versions.restoreForbiddenAction');
    status.classList.remove('hidden');
  }
  actions.append(cancel, confirm);
  content.appendChild(actions);

  const modal = createModal({
    title: t('skills.versions.restoreTitle', { number: label }),
    content,
    size: 'md',
    className: SKILL_MODAL_CLASS,
    closeOnBackdrop: false,
    closeOnEscape: true,
    onClose: () => modal.element.remove(),
  });
  cancel.addEventListener('click', () => {
    modal.close();
    modal.element.remove();
  });

  confirm.addEventListener('click', () => {
    confirm.disabled = true;
    cancel.disabled = true;
    confirm.textContent = t('skills.versions.restoring');
    status.classList.add('hidden');
    const message = textarea.value.trim();
    void restoreSkillVersion(skillId, detail.version_number, message || undefined)
      .then((updated) => {
        modal.close();
        modal.element.remove();
        showNotification(
          t('skills.versions.restoreSuccessFrom', {
            number: label,
            next:
              updated.current_version_number != null
                ? formatSkillVersionLabel(updated.current_version_number)
                : nextLabel,
          }),
          'success'
        );
        options.onRestored(updated);
        const target = updated.current_version_number ?? null;
        return options.onDone(target);
      })
      .catch((error: unknown) => {
        status.textContent = errorMessage(error);
        status.classList.remove('hidden');
        confirm.disabled = !options.canRestore;
        cancel.disabled = false;
        confirm.textContent = t('skills.versions.restoreTo', { number: label });
      });
  });

  document.body.appendChild(modal.element);
  modal.open();
  setTimeout(() => textarea.focus(), 0);
}

/** Create the version panel content for the 版本历史 tab. */
export function createSkillVersionsPanel(
  skill: SkillDetail,
  options: SkillVersionsOptions = {}
): SkillVersionsHandle {
  const root = element(
    'section',
    'skill-versions flex h-full min-h-0 w-full flex-1 flex-col md:flex-row'
  );
  root.setAttribute('aria-label', t('skills.versions.heading'));

  const listPane = element(
    'div',
    'flex w-full min-h-0 shrink-0 flex-col border-b border-line md:w-[300px] lg:w-[320px] xl:w-[340px] md:border-b-0 md:border-r dark:border-line'
  );
  listPane.setAttribute('aria-label', t('skills.versions.selectRegion'));
  const listBar = element(
    'div',
    'flex shrink-0 items-center justify-between gap-2 border-b border-line px-3.5 py-2 text-xs text-muted-ink dark:border-line dark:text-muted-ink'
  );
  const countText = element('span', 'version-count-text', t('skills.versions.loading'));
  listBar.append(countText);
  const listScroll = element('div', 'min-h-0 flex-1 overflow-y-auto');
  const list = element('ol', 'm-0 list-none space-y-0 p-0');
  list.setAttribute('aria-label', t('skills.versions.heading'));
  listScroll.appendChild(list);
  const listStatus = element('p', 'hidden px-3.5 py-2 text-xs text-danger dark:text-danger');
  listStatus.setAttribute('role', 'alert');
  listPane.append(listBar, listScroll, listStatus);

  const detailPane = element(
    'section',
    'version-detail flex min-h-0 min-w-0 flex-1 flex-col bg-surface dark:bg-surface'
  );
  detailPane.setAttribute('aria-label', t('skills.versions.previewLabel'));
  root.append(listPane, detailPane);

  let versions: SkillVersionSummary[] = options.initialVersions ?? [];
  let currentNumber: number | null = skill.current_version_number ?? null;
  let selectedNumber: number | null = null;
  let requestId = 0;
  let disposed = false;
  let canEditMessages = false;
  let listEditingNumber: number | null = null;
  let detailEditing = false;
  let messageClamped = true;

  const isVersionCurrent = (v: Pick<SkillVersionSummary, 'version_number'>): boolean =>
    currentNumber !== null
      ? v.version_number === currentNumber
      : v.version_number === versions[0]?.version_number;

  const currentVersionNumber = (): number | null =>
    currentNumber ?? versions[0]?.version_number ?? null;

  const emitListChange = (): void => {
    options.onVersionsChange?.(versions, currentVersionNumber());
  };

  const openListEditor = (versionNumber: number): void => {
    listEditingNumber = versionNumber;
    renderList();
    const ta = list.querySelector<HTMLTextAreaElement>(
      `[data-msg-for="${versionNumber}"] textarea`
    );
    ta?.focus();
  };

  const buildEditor = (
    target: HTMLElement,
    versionNumber: number,
    initial: string,
    onCancel: () => void
  ): HTMLElement => {
    const wrapper = element(
      'div',
      `mt-2 space-y-1.5 ${target === detailPane ? '' : 'ver-edit-box'}`
    );
    const label = element('label', 'sr-only', t('skills.versions.editMessageLabel'));
    const inputId = `skill-version-message-${versionNumber}-${target === detailPane ? 'd' : 'l'}`;
    label.htmlFor = inputId;
    const textarea = element(
      'textarea',
      'w-full rounded-control border border-line-strong bg-surface p-2 text-xs leading-relaxed text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:border-line-strong dark:bg-surface dark:text-ink'
    );
    textarea.id = inputId;
    textarea.rows = target === detailPane ? 3 : 2;
    textarea.maxLength = MAX_MESSAGE_LENGTH;
    textarea.value = initial;
    if (target !== detailPane) wrapper.dataset['msgFor'] = String(versionNumber);
    else wrapper.classList.add('detail-msg-editor');

    const status = element('p', 'hidden text-xs text-danger dark:text-danger');
    status.setAttribute('role', 'alert');
    const actions = element('div', 'flex flex-wrap items-center gap-2');
    const save = button(
      t('actions.save'),
      `version-msg-save ${target === detailPane ? 'detail-msg-save ' : ''}${PRIMARY_BTN}`
    );
    const cancel = button(t('actions.cancel'), 'version-msg-cancel ' + SECONDARY_BTN);
    actions.append(save, cancel);

    textarea.addEventListener('input', () => status.classList.add('hidden'));
    const stop = (e: Event): void => e.stopPropagation();
    wrapper.addEventListener('click', stop);
    wrapper.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    });
    cancel.addEventListener('click', (e) => {
      e.stopPropagation();
      onCancel();
    });
    save.addEventListener('click', (e) => {
      e.stopPropagation();
      save.disabled = true;
      cancel.disabled = true;
      status.classList.add('hidden');
      void updateSkillVersionMessage(skill.id, versionNumber, textarea.value)
        .then((updated) => {
          if (disposed) return;
          showNotification(t('skills.versions.messageSaved'), 'success');
          listEditingNumber = null;
          detailEditing = false;
          void reloadVersionsPreserving().then(() => {
            if (selectedNumber === updated.version_number) {
              void selectVersion(updated.version_number);
            } else {
              renderList();
            }
          });
        })
        .catch((error: unknown) => {
          if (disposed) return;
          const apiError = toSkillApiError(error);
          status.textContent =
            apiError.code === 'MESSAGE_TOO_LONG'
              ? t('skills.errors.MESSAGE_TOO_LONG')
              : errorMessage(error);
          status.classList.remove('hidden');
          save.disabled = false;
          cancel.disabled = false;
        });
    });

    wrapper.append(label, textarea, status, actions);
    return wrapper;
  };

  const renderList = (): void => {
    countText.textContent = t('skills.versions.listSummary', {
      count: versions.length,
      interpolation: { escapeValue: false },
    });

    if (versions.length === 0) {
      list.replaceChildren(
        element(
          'li',
          'px-4 py-8 text-center text-xs text-muted-ink dark:text-muted-ink',
          t('skills.versions.empty')
        )
      );
      return;
    }

    const query = (root.dataset['filter'] ?? '').trim().toLowerCase();
    const visible = query
      ? versions.filter((v) =>
          `${versionLabel(v)} ${v.semantic_version ?? ''} ${v.message ?? ''} ${v.author ?? ''}`
            .toLowerCase()
            .includes(query)
        )
      : versions;

    list.replaceChildren(
      ...visible.map((version) => {
        const num = version.version_number;
        const selected = num === selectedNumber;
        const isCurrent = isVersionCurrent(version);
        const li = element(
          'li',
          `version-item relative border-b border-line transition-colors dark:border-line ${selected ? 'bg-accent-soft dark:bg-accent-soft before:absolute before:inset-y-0 before:left-0 before:z-10 before:w-[3px] before:bg-accent-solid' : 'bg-surface hover:bg-raised dark:bg-surface dark:hover:bg-raised'}`
        );
        li.dataset['versionNumber'] = String(num);
        li.dataset['selected'] = String(selected);
        li.setAttribute('aria-current', selected ? 'true' : 'false');

        const selectBtn = element(
          'button',
          'block w-full cursor-pointer bg-transparent px-3.5 pt-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent'
        );
        selectBtn.type = 'button';
        selectBtn.classList.add('version-select-btn');
        selectBtn.setAttribute('aria-pressed', String(selected));

        const top = element('div', 'flex min-w-0 flex-wrap items-center gap-1.5');
        top.appendChild(
          element(
            'span',
            'text-sm font-semibold tabular-nums text-ink dark:text-ink',
            versionLabel(version)
          )
        );
        if (version.semantic_version) {
          top.appendChild(
            element(
              'span',
              'font-mono text-xs text-muted-ink dark:text-muted-ink',
              version.semantic_version
            )
          );
        }
        if (isCurrent) top.appendChild(pill(t('skills.versions.current'), 'current'));
        const time = formatSkillTimestamp(version.created_at);
        if (time) {
          const timeSpan = element(
            'span',
            'ml-auto whitespace-nowrap text-[11px] tabular-nums text-muted-ink dark:text-muted-ink',
            time.short
          );
          timeSpan.title = `${time.absolute}（${time.relative}）`;
          top.appendChild(timeSpan);
        }

        const msg = element(
          'p',
          `mt-1 line-clamp-2 text-xs leading-relaxed ${version.message ? 'text-ink-2 dark:text-ink-2' : 'italic text-muted-ink dark:text-muted-ink'}`,
          version.message || t('skills.versions.noMessage')
        );

        selectBtn.append(top, msg);
        selectBtn.addEventListener('click', () => void selectVersion(num));
        li.appendChild(selectBtn);

        const foot = element('div', 'flex min-h-7 items-center gap-1 px-3.5 pb-2');
        const metaLine = element(
          'span',
          'min-w-0 truncate text-[11px] text-muted-ink dark:text-muted-ink'
        );
        metaLine.textContent = [
          version.author || '',
          t('skills.detail.files', { count: version.file_count }),
          formatBytes(version.total_bytes),
        ]
          .filter(Boolean)
          .join(' · ');
        foot.appendChild(metaLine);
        const footActs = element('span', 'ml-auto flex shrink-0 items-center gap-0.5');
        foot.appendChild(footActs);
        const dl = document.createElement('a');
        dl.className =
          'inline-flex h-7 w-7 items-center justify-center rounded-control text-muted-ink hover:bg-raised hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:text-muted-ink dark:hover:bg-raised dark:hover:text-ink';
        dl.href = downloadSkillVersionUrl(skill.id, num);
        dl.setAttribute('download', '');
        dl.setAttribute(
          'aria-label',
          t('skills.versions.downloadAria', { number: versionLabel(version) })
        );
        dl.title = t('skills.versions.downloadShort');
        dl.appendChild(createSkillIcon('download', 'h-3.5 w-3.5'));
        footActs.appendChild(dl);

        if (canEditMessages) {
          const edit = iconButton(
            t('skills.versions.editAria', { number: versionLabel(version) }),
            'edit',
            `version-row-edit ${listEditingNumber === num ? 'text-accent' : ''}`
          );
          edit.dataset['editMessage'] = String(num);
          edit.setAttribute('aria-expanded', String(listEditingNumber === num));
          edit.addEventListener('click', () => {
            if (listEditingNumber === num) {
              listEditingNumber = null;
              renderList();
            } else {
              openListEditor(num);
            }
          });
          footActs.appendChild(edit);
        }

        li.appendChild(foot);
        if (listEditingNumber === num) {
          const editorWrap = element('div', 'px-3.5 pb-3');
          editorWrap.dataset['msgFor'] = String(num);
          editorWrap.appendChild(
            buildEditor(bodyTargetForList(), num, version.message ?? '', () => {
              listEditingNumber = null;
              renderList();
            })
          );
          li.appendChild(editorWrap);
        }
        return li;
      })
    );

    list.onkeydown = (event) => {
      if ((event.target as Element | null)?.closest('textarea, input')) return;
      const currentBtn = (event.target as Element | null)?.closest<HTMLElement>(
        '.version-select-btn'
      );
      if (!currentBtn) return;
      const currentLi = currentBtn.closest<HTMLElement>('.version-item');
      const currentNum = Number(currentLi?.dataset['versionNumber']);
      const idx = visible.findIndex((v) => v.version_number === currentNum);
      let target: number | undefined;
      if (event.key === 'ArrowDown' && idx >= 0 && idx < visible.length - 1)
        target = visible[idx + 1]?.version_number;
      else if (event.key === 'ArrowUp' && idx > 0) target = visible[idx - 1]?.version_number;
      else if (event.key === 'Home' && visible.length) target = visible[0]?.version_number;
      else if (event.key === 'End' && visible.length)
        target = visible[visible.length - 1]?.version_number;
      if (target !== undefined) {
        event.preventDefault();
        void selectVersion(target).then(() => {
          list
            .querySelector<HTMLElement>(`[data-version-number="${target}"] .version-select-btn`)
            ?.focus();
        });
      }
    };
  };

  const bodyTargetForList = (): HTMLElement => list;

  const showPreviewBanner = (container: HTMLElement, isCurrent: boolean): void => {
    container.replaceChildren();
    if (isCurrent || currentVersionNumber() === null) return;
    const currentLabel = formatSkillVersionLabel(currentVersionNumber() as number);
    const banner = element(
      'div',
      'history-preview-banner flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-raised px-4 py-2 text-xs text-ink-2 dark:border-line dark:bg-raised dark:text-ink-2'
    );
    const text = element('span');
    text.textContent = `${t('skills.versions.previewingHistory')} `;
    const strong = element(
      'strong',
      'font-semibold text-ink dark:text-ink',
      versionLabelFor(selectedNumber)
    );
    text.appendChild(strong);
    text.appendChild(document.createTextNode(` ${t('skills.versions.previewingHint')}`));

    const back = button(
      t('skills.versions.backToCurrent', { number: currentLabel }),
      'back-to-current min-h-0 bg-transparent px-1.5 py-0.5 text-xs font-medium text-accent hover:underline dark:text-accent'
    );
    back.addEventListener('click', () => {
      const target = currentVersionNumber();
      if (target !== null) void selectVersion(target);
    });
    banner.append(text, back);
    container.appendChild(banner);
  };

  const versionLabelFor = (num: number | null): string =>
    num === null ? '' : formatSkillVersionLabel(num);

  const renderDetail = (detail: SkillVersionDetail): void => {
    const isCurrent =
      detail.is_current || (currentNumber !== null && detail.version_number === currentNumber);
    const label = versionLabel(detail);
    options.onSelectionChange?.(detail.version_number, isCurrent);

    const detailWrap = element('div', 'flex h-full min-h-0 flex-col');

    // Preview history banner strip (sits above the subheader so 回到当前版本 is always reachable)
    const bannerHolder = element('div', 'shrink-0');
    showPreviewBanner(bannerHolder, isCurrent);

    const head = element(
      'div',
      'version-detail-head flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5 dark:border-line'
    );
    const headLeft = element('div', 'flex min-w-0 flex-wrap items-center gap-2');
    headLeft.appendChild(
      element('h3', 'm-0 text-lg font-semibold tabular-nums text-ink dark:text-ink', label)
    );
    headLeft.appendChild(
      pill(
        isCurrent ? t('skills.versions.currentVersionTag') : t('skills.versions.historyVersionTag'),
        isCurrent ? 'current' : 'history'
      )
    );
    if (detail.semantic_version) {
      headLeft.appendChild(
        element(
          'span',
          'font-mono text-xs text-muted-ink dark:text-muted-ink',
          detail.semantic_version
        )
      );
    }

    const headActions = element(
      'div',
      'version-detail-actions flex shrink-0 flex-wrap items-center gap-2'
    );
    if (isCurrent) {
      headActions.appendChild(
        element('span', 'text-xs text-muted-ink dark:text-muted-ink', t('skills.versions.inUse'))
      );
    }
    const download = document.createElement('a');
    download.className = `${BUTTON_BASE} ${isCurrent ? PRIMARY_BTN : SECONDARY_BTN} version-download-btn`;
    download.href = downloadSkillVersionUrl(skill.id, detail.version_number);
    download.setAttribute('download', '');
    download.setAttribute('aria-label', t('skills.versions.downloadAria', { number: label }));
    download.append(
      createSkillIcon('download', 'h-3.5 w-3.5'),
      document.createTextNode(
        isCurrent ? t('skills.versions.downloadCurrent') : t('skills.versions.download')
      )
    );
    headActions.appendChild(download);

    if (!isCurrent && detail.can_restore) {
      const restore = button(
        t('skills.versions.restoreTo', { number: label }),
        'version-restore-btn ' + PRIMARY_BTN
      );
      restore.addEventListener('click', () => {
        confirmRestore({
          skillId: skill.id,
          detail,
          versions,
          canRestore: detail.can_restore,
          onRestored: (updated) => {
            currentNumber = updated.current_version_number ?? currentNumber;
            skill.current_version_number = currentNumber;
            options.onRestored?.(updated);
          },
          onDone: async (newNumber) => {
            await refresh(newNumber);
          },
        });
      });
      headActions.appendChild(restore);
    }

    head.append(headLeft, headActions);

    const body = element('div', 'version-detail-body min-h-0 flex-1 overflow-y-auto p-4');
    const metaLine = element(
      'div',
      'mb-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-ink dark:text-muted-ink'
    );
    const authorSpan = element('span');
    authorSpan.textContent = t('skills.versions.author', { author: detail.author });
    metaLine.appendChild(authorSpan);
    const time = formatSkillTimestamp(detail.created_at);
    if (time) {
      metaLine.appendChild(element('span', undefined, '·'));
      const timeEl = element('time', '', `${time.absolute}（${time.relative}）`);
      timeEl.setAttribute('datetime', detail.created_at ?? time.iso);
      timeEl.title = time.full;
      metaLine.appendChild(timeEl);
    }
    metaLine.appendChild(element('span', undefined, '·'));
    metaLine.appendChild(
      element('span', undefined, t('skills.detail.files', { count: detail.file_count }))
    );
    metaLine.appendChild(element('span', undefined, '·'));
    metaLine.appendChild(element('span', undefined, formatBytes(detail.total_bytes)));

    const msgBlock = element('div', 'mb-4 rounded-card border border-line p-3 dark:border-line');
    const msgHead = element(
      'div',
      'mb-1.5 flex items-center justify-between gap-2 text-xs text-muted-ink dark:text-muted-ink'
    );
    msgHead.appendChild(element('span', undefined, t('skills.versions.editMessageLabel')));
    const editToggle = button(
      detailEditing ? t('skills.versions.collapseEdit') : t('skills.versions.editMessage'),
      'min-h-0 bg-transparent px-1 py-0.5 text-xs font-medium text-accent hover:underline detail-edit-msg-btn dark:text-accent'
    );
    editToggle.hidden = !detail.can_restore;
    if (!detail.can_restore) editToggle.classList.add('hidden');
    editToggle.setAttribute('aria-expanded', String(detailEditing));
    msgHead.appendChild(editToggle);
    msgBlock.appendChild(msgHead);

    editToggle.addEventListener('click', () => {
      detailEditing = !detailEditing;
      renderDetail(detail);
      if (detailEditing)
        detailPane.querySelector<HTMLTextAreaElement>('.detail-msg-editor textarea')?.focus();
    });

    if (detailEditing) {
      msgBlock.appendChild(
        buildEditor(detailPane, detail.version_number, detail.message ?? '', () => {
          detailEditing = false;
          renderDetail(detail);
        })
      );
    } else {
      const text = element(
        'p',
        `version-message m-0 text-sm leading-relaxed text-ink dark:text-ink whitespace-pre-wrap break-words ${messageClamped && (detail.message ?? '').length > 150 ? 'line-clamp-5' : ''}`
      );
      text.textContent = detail.message || t('skills.versions.noMessage');
      msgBlock.appendChild(text);
      if ((detail.message ?? '').length > 150) {
        const more = button(
          messageClamped ? t('skills.versions.expandFull') : t('skills.versions.collapseText'),
          'mt-1.5 min-h-0 bg-transparent px-0 py-0 text-xs text-accent hover:underline detail-msg-more dark:text-accent'
        );
        more.addEventListener('click', () => {
          messageClamped = !messageClamped;
          renderDetail(detail);
        });
        msgBlock.appendChild(more);
      }
    }

    const filesHeader = element(
      'div',
      'mb-2 flex flex-wrap items-center justify-between gap-2 text-xs'
    );
    filesHeader.appendChild(
      element('strong', 'font-semibold text-ink dark:text-ink', t('skills.versions.filesOfVersion'))
    );
    filesHeader.appendChild(
      element(
        'span',
        'text-muted-ink dark:text-muted-ink',
        isCurrent
          ? t('skills.versions.matchesCurrent')
          : t('skills.versions.readonlySnapshot', { number: label })
      )
    );

    const explorerBox = element(
      'div',
      'h-[360px] overflow-hidden rounded-card border border-line dark:border-line'
    );
    explorerBox.appendChild(renderFileBrowser(skill.id, detail));

    body.append(metaLine, msgBlock, filesHeader, explorerBox);
    detailWrap.append(bannerHolder, head, body);
    detailPane.replaceChildren(detailWrap);
  };

  const selectVersion = async (versionNumber: number): Promise<void> => {
    selectedNumber = versionNumber;
    detailEditing = false;
    messageClamped = true;
    if (listEditingNumber !== null && listEditingNumber !== versionNumber) {
      listEditingNumber = null;
    }
    renderList();
    const currentRequest = ++requestId;
    const loading = element(
      'p',
      'p-6 text-sm text-muted-ink dark:text-muted-ink',
      t('skills.versions.previewLoading')
    );
    loading.setAttribute('role', 'status');
    detailPane.replaceChildren(loading);
    try {
      const detail = await getSkillVersion(skill.id, versionNumber);
      if (disposed || currentRequest !== requestId) return;
      if (detail.is_current && currentNumber === null) currentNumber = detail.version_number;
      const editable = detail.can_restore;
      renderDetail(detail);
      if (editable !== canEditMessages) {
        canEditMessages = editable;
        renderList();
      }
    } catch (error) {
      if (disposed || currentRequest !== requestId) return;
      const wrapper = element('div', 'p-6');
      const message = element('p', 'text-sm text-danger dark:text-danger', errorMessage(error));
      message.setAttribute('role', 'alert');
      const retry = button(t('actions.retry'), SECONDARY_BTN + ' mt-3');
      retry.addEventListener('click', () => void selectVersion(versionNumber));
      wrapper.append(message, retry);
      detailPane.replaceChildren(wrapper);
    }
  };

  const reloadVersionsPreserving = async (): Promise<void> => {
    const currentRequest = ++requestId;
    try {
      const updated = await listSkillVersions(skill.id);
      if (disposed || currentRequest !== requestId) return;
      versions = updated;
      currentNumber = skill.current_version_number ?? updated[0]?.version_number ?? currentNumber;
      renderList();
      emitListChange();
    } catch {
      // Keep the current list; the detail pane still works.
    }
  };

  const renderEmpty = (): void => {
    countText.textContent = t('skills.versions.listSummary', {
      count: 0,
      interpolation: { escapeValue: false },
    });
    const empty = element(
      'div',
      'flex h-full flex-col items-center justify-center gap-2 p-8 text-center'
    );
    const title = element(
      'p',
      'text-sm font-semibold text-ink dark:text-ink',
      t('skills.versions.emptyTitle')
    );
    const desc = element(
      'p',
      'max-w-xs text-xs text-muted-ink dark:text-muted-ink',
      t('skills.versions.description')
    );
    empty.append(title, desc);
    detailPane.replaceChildren(empty);
  };

  const refresh = async (preferVersion?: number | null): Promise<void> => {
    const currentRequest = ++requestId;
    listStatus.classList.add('hidden');
    list.replaceChildren(
      element(
        'li',
        'px-4 py-6 text-xs text-muted-ink dark:text-muted-ink',
        t('skills.versions.loading')
      )
    );
    try {
      const updated = await listSkillVersions(skill.id);
      if (disposed || currentRequest !== requestId) return;
      versions = updated;
      if (versions.length === 0) {
        currentNumber = null;
        selectedNumber = null;
        list.replaceChildren(
          element(
            'li',
            'version-list-empty px-4 py-8 text-center text-xs text-muted-ink dark:text-muted-ink',
            t('skills.versions.empty')
          )
        );
        countText.textContent = t('skills.versions.listSummary', {
          count: 0,
          interpolation: { escapeValue: false },
        });
        renderEmpty();
        emitListChange();
        options.onSelectionChange?.(null, true);
        return;
      }
      const knownCurrent = currentNumber ?? skill.current_version_number ?? null;
      currentNumber =
        knownCurrent != null && updated.some((v) => v.version_number === knownCurrent)
          ? knownCurrent
          : (updated[0]?.version_number ?? null);
      const target =
        preferVersion != null && updated.some((v) => v.version_number === preferVersion)
          ? preferVersion
          : (currentNumber ?? updated[0]?.version_number ?? null);
      emitListChange();
      if (target !== null) await selectVersion(target);
    } catch (error) {
      if (disposed || currentRequest !== requestId) return;
      list.replaceChildren();
      listStatus.textContent = errorMessage(error);
      listStatus.classList.remove('hidden');
      detailPane.replaceChildren();
      const errBox = element(
        'div',
        'flex flex-col items-center justify-center gap-3 p-8 text-center'
      );
      errBox.appendChild(element('p', 'text-sm text-danger dark:text-danger', errorMessage(error)));
      const retry = button(t('actions.retry'), 'version-list-retry ' + SECONDARY_BTN);
      retry.addEventListener('click', () => void refresh());
      errBox.appendChild(retry);
      detailPane.appendChild(errBox);
    }
  };

  if (options.initialVersions) {
    canEditMessages = false;
    currentNumber =
      skill.current_version_number != null &&
      versions.some((v) => v.version_number === skill.current_version_number)
        ? skill.current_version_number
        : (versions[0]?.version_number ?? null);
    const initialTarget = currentNumber ?? versions[0]?.version_number ?? null;
    renderList();
    emitListChange();
    if (initialTarget !== null) {
      void selectVersion(initialTarget);
    } else {
      renderEmpty();
    }
  } else {
    void refresh();
  }
  return {
    element: root,
    refresh: () => refresh(),
    selectVersion,
    setFilter: (query: string) => {
      root.dataset['filter'] = query;
      renderList();
    },
    dispose: () => {
      disposed = true;
      requestId += 1;
    },
  };
}
