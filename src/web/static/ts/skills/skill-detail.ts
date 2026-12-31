/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Skill detail modal (Item 308 redesign): fixed header + management menu,
 * three tabs (概览 / 文件 / 版本历史) with independent inner scrolling, a
 * single master-detail version history, compact collapsible format warnings,
 * and a 32x32 top-right × close button.
 *
 * Only server-sanitised `instructions_html` (overview excerpt) is inserted as
 * HTML through raw(); everything else is set with textContent or built from
 * DOM nodes.
 */

import { createModal } from '@components';
import { t } from '@/utils/i18n';
import { notifyTrashMove } from '@/app/trash-undo';
import { setFavorite } from '@/app/prompt-crud';
import { createFavoriteControl } from '@/app/favorite-control';
import { confirmAsync } from '@/utils/dialogs';
import { createFocusTrap } from '@/utils/keyboard-nav';
import { showNotification } from '@/utils/notifications';
import { html, raw } from '@/utils/safe-html';
import { itemPermissions } from '@/items/permissions';
import { createTypeBadge, createVersionBadge } from './skill-card';
import {
  deleteSkill,
  downloadSkillUrl,
  getSkill,
  listSkillVersions,
  toSkillApiError,
  updateSkill,
  type SkillDetail,
  type SkillFileEntry,
  type SkillUpdate,
  type SkillVersionSummary,
} from './skill-api';
import { createFileTree, type FileTreeHandle } from './skill-file-tree';
import { createFileViewer, type FileViewerHandle } from './skill-file-viewer';
import { createSkillIcon } from './skill-icons';
import { describeSkillError, describeWarnings, formatBytes } from './skill-messages';
import { openSkillReplaceDialog } from './skill-import';
import { createSkillVersionsPanel, type SkillVersionsHandle } from './skill-versions';
import { formatSkillTimestamp } from './skill-time';
import { SKILL_MODAL_CLASS } from './skill-modal';

export interface SkillDetailOptions {
  /** Called after the skill was edited, replaced or deleted, so lists can refresh. */
  onChanged?: () => void;
  /** Called after the view closed. */
  onClose?: () => void;
  /** Use an already-fetched skill (for example right after an import). */
  initial?: SkillDetail;
  /** Initial tab (defaults to 'files'). */
  initialTab?: SkillTab;
}

export interface SkillDetailHandle {
  element: HTMLElement;
  close: () => void;
}

export type SkillTab = 'overview' | 'files' | 'versions';

const BUTTON_PRIMARY =
  'skill-btn-primary inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-control bg-accent-solid px-3 text-xs font-medium text-white transition hover:bg-accent-solid-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50';
const BUTTON_SECONDARY =
  'skill-btn-secondary inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-control border border-line-strong bg-surface px-3 text-xs font-medium text-ink transition hover:bg-raised focus:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:border-line-strong dark:bg-surface dark:text-ink dark:hover:bg-raised disabled:opacity-50';
const BUTTON_SUBMIT =
  'min-h-[36px] rounded-control bg-accent-solid px-4 py-1.5 text-sm font-medium text-white hover:bg-accent-solid-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const BUTTON_CANCEL =
  'min-h-[36px] rounded-control border border-line-strong bg-surface px-4 py-1.5 text-sm font-medium text-ink hover:bg-raised dark:border-line-strong dark:bg-surface dark:text-ink dark:hover:bg-raised';

function el<K extends keyof HTMLElementTagNameMap>(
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
  const node = el('button', `${className} cursor-pointer`, label);
  node.type = 'button';
  return node;
}

function iconButton(
  label: string,
  title: string,
  icon: Parameters<typeof createSkillIcon>[0],
  cls: string
): HTMLButtonElement {
  const node = el('button', cls);
  node.type = 'button';
  node.title = title;
  node.setAttribute('aria-label', label);
  node.appendChild(createSkillIcon(icon, 'h-[18px] w-[18px]'));
  return node;
}

function paragraph(text: string, className: string): HTMLParagraphElement {
  return el('p', className, text);
}

function splitTags(value: string): string[] {
  return value
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '');
}

function isMarkdownFile(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

/** Open the detail view for a skill. */
export function openSkillDetail(
  skillId: number,
  options: SkillDetailOptions = {}
): SkillDetailHandle {
  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const previousBodyOverflow = document.body.style.overflow;

  const overlay = document.createElement('div');
  overlay.className =
    'skill-detail-overlay fixed inset-0 z-40 flex items-center justify-center bg-black/45 p-0 md:p-5 lg:p-8';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.dataset.skillId = String(skillId);

  const panel = document.createElement('div');
  panel.className =
    'skill-detail-panel relative flex h-[100dvh] w-screen flex-col overflow-hidden bg-surface text-ink shadow-modal md:h-[min(100%,900px)] md:w-[min(1240px,calc(100vw-3rem))] md:rounded-panel md:border md:border-line';
  overlay.appendChild(panel);

  const trap = createFocusTrap(overlay, { manageFocus: false });
  let closed = false;
  let disposeVersions: (() => void) | null = null;
  let latestSkill: SkillDetail | null = null;
  let activeTab: SkillTab = options.initialTab ?? 'files';
  let loadedSkill = false;
  let menuOpen = false;

  // Session-level UI state for this modal instance.
  let warningExpanded = false;
  let warningDismissed = false;
  let fileQuery = '';
  let versionQuery = '';
  let selectedFilePath: string | null = null;
  let selectedVersionIsCurrent = true;
  let versionCountLoaded: number | null = null;
  let versionsHandle: SkillVersionsHandle | null = null;
  let cachedVersions: SkillVersionSummary[] | null = null;
  let repaintFilesTree: (() => void) | null = null;

  const closeMenu = (restoreFocus = false): void => {
    menuOpen = false;
    panel.querySelector('#skill-manage-menu')?.remove();
    const trigger = panel.querySelector<HTMLButtonElement>('#skill-manage-btn');
    trigger?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger?.focus();
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onKeydown, true);
    document.removeEventListener('mousedown', onDocumentMousedown);
    disposeVersions?.();
    disposeVersions = null;
    trap.deactivate();
    document.body.style.overflow = previousBodyOverflow;
    overlay.remove();
    previousFocus?.focus?.();
    options.onClose?.();
  };

  function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  function openSubDialogs(): HTMLElement[] {
    // Match dialogs that actually cover this modal: rendered (non-zero client
    // rects, excludes `md:hidden` off-canvas drawers and `.hidden` createModal
    // overlays) and not inside our own detail modal. Sub-dialogs use z-50 (or
    // higher) above this modal's z-40.
    return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter((d) => {
      if (d.classList.contains('skill-detail-overlay') || overlay.contains(d)) return false;
      if (d.classList.contains('hidden') || d.closest('.hidden, [hidden]')) return false;
      if (d.getClientRects().length === 0) return false;
      const z = Number.parseInt(window.getComputedStyle(d).zIndex || '0', 10);
      return Number.isFinite(z) ? z >= 50 : true;
    });
  }

  function hasOpenSubDialog(): boolean {
    return openSubDialogs().length > 0;
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      // Let text inputs keep their own Escape handling (e.g. cancelling an inline
      // message editor, or letting a createModal textarea bubble Escape close it).
      if (isTypingTarget(event.target)) return;
      if (menuOpen) {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
        return;
      }
      const subs = openSubDialogs();
      if (subs.length > 0) {
        // The library's global keydown shortcut stops propagation of Escape on
        // document (capture), which would starve createModal's bubble listener.
        // Close the topmost sub-dialog via its own standard close button so its
        // full cleanup and focus restoration still run.
        event.preventDefault();
        event.stopPropagation();
        const top = subs.at(-1);
        if (!top) return;
        const closeBtn = top.querySelector<HTMLButtonElement>('button[aria-label="Close modal"]');
        if (closeBtn) closeBtn.click();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (hasOpenSubDialog() || isTypingTarget(event.target)) return;
    if (event.key === '1') {
      event.preventDefault();
      switchTab('overview');
    } else if (event.key === '2' || event.key === 'f' || event.key === 'F') {
      event.preventDefault();
      switchTab('files');
    } else if (event.key === '3' || event.key === 'v' || event.key === 'V') {
      event.preventDefault();
      switchTab('versions');
    }
  }
  // Use window capture so Escape reaches this dialog before the library's
  // document-capture shortcut dispatcher calls stopPropagation() on Escape.
  window.addEventListener('keydown', onKeydown, true);

  function onDocumentMousedown(event: MouseEvent): void {
    if (!menuOpen) return;
    const target = event.target as Element | null;
    if (!target?.closest('.skill-manage-wrap')) closeMenu();
  }
  document.addEventListener('mousedown', onDocumentMousedown);

  // Backdrop press + release on overlay itself closes the view.
  let pressStartedOnOverlay = false;
  overlay.addEventListener('mousedown', (event) => {
    pressStartedOnOverlay = event.target === overlay;
  });
  overlay.addEventListener('mouseup', (event) => {
    const shouldClose = pressStartedOnOverlay && event.target === overlay;
    pressStartedOnOverlay = false;
    if (shouldClose) close();
  });

  const closeButton = iconButton(
    t('skills.detail.closeAria'),
    t('skills.detail.closeTitle'),
    'close',
    'skill-close-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-muted-ink transition hover:bg-raised hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:text-muted-ink dark:hover:text-ink'
  );
  closeButton.addEventListener('click', close);

  const showLoading = (): void => {
    disposeVersions?.();
    disposeVersions = null;
    panel.replaceChildren();
    const header = el(
      'header',
      'flex min-h-[68px] shrink-0 items-center gap-4 border-b border-line px-4 md:px-6 dark:border-line'
    );
    header.append(closeButton);
    const skel = el('div', 'min-w-0 flex-1 space-y-2');
    skel.append(
      el('div', 'h-4 w-56 max-w-full animate-pulse rounded bg-raised'),
      el('div', 'h-3 w-72 max-w-full animate-pulse rounded bg-raised')
    );
    header.prepend(skel);
    const tabs = el(
      'div',
      'flex h-11 shrink-0 items-center gap-6 border-b border-line px-4 md:px-6 dark:border-line'
    );
    tabs.append(
      el('div', 'h-3 w-10 animate-pulse rounded bg-raised'),
      el('div', 'h-3 w-14 animate-pulse rounded bg-raised'),
      el('div', 'h-3 w-20 animate-pulse rounded bg-raised')
    );
    const body = el('div', 'skill-loading min-h-0 flex-1 space-y-3 overflow-hidden p-6');
    body.setAttribute('aria-busy', 'true');
    body.setAttribute('role', 'status');
    body.setAttribute('aria-label', t('skills.detail.loading'));
    for (const width of ['60%', '92%', '78%', '88%', '55%', '90%']) {
      const bar = el('div', 'h-3.5 animate-pulse rounded bg-raised');
      bar.style.width = width;
      body.appendChild(bar);
    }
    panel.append(header, tabs, body);
  };

  const showLoadError = (error: unknown): void => {
    loadedSkill = false;
    disposeVersions?.();
    disposeVersions = null;
    const status = toSkillApiError(error).status;
    panel.replaceChildren();

    const header = el(
      'header',
      'flex min-h-[68px] shrink-0 items-center justify-between gap-4 border-b border-line px-4 md:px-6 dark:border-line'
    );
    header.append(
      el('h2', 'text-xl font-semibold text-ink dark:text-ink', t('skills.detail.titleFallback')),
      closeButton
    );
    panel.appendChild(header);

    const box = el(
      'div',
      'flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center'
    );
    box.appendChild(
      createSkillIcon(status === 401 || status === 403 ? 'lock' : 'error', 'h-9 w-9 text-muted-ink')
    );
    box.appendChild(
      el(
        'h3',
        'skill-load-error m-0 text-base font-semibold text-ink dark:text-ink',
        t('skills.detail.loadError')
      )
    );
    const msg = el(
      'p',
      'skill-load-error m-0 max-w-sm text-xs text-muted-ink dark:text-muted-ink',
      status === 401 || status === 403
        ? t('skills.versions.errors.forbidden')
        : describeSkillError(toSkillApiError(error)).message
    );
    msg.setAttribute('role', 'alert');
    box.appendChild(msg);

    const actions = el('div', 'mt-2 flex flex-wrap justify-center gap-2');
    if (status !== 401 && status !== 403) {
      const retry = button(t('actions.retry'), BUTTON_PRIMARY);
      retry.addEventListener('click', () => void reload());
      actions.appendChild(retry);
    }
    const dismiss = button(
      status === 401 || status === 403
        ? t('skills.detail.backToLibrary')
        : t('skills.detail.closeAria'),
      BUTTON_SECONDARY
    );
    dismiss.addEventListener('click', close);
    actions.appendChild(dismiss);
    box.appendChild(actions);
    panel.appendChild(box);
    overlay.setAttribute('aria-label', t('skills.detail.loadError'));
  };

  const reload = async (): Promise<void> => {
    showLoading();
    if (!overlay.isConnected) {
      document.body.appendChild(overlay);
    }
    document.body.style.overflow = 'hidden';
    try {
      const skill = await getSkill(skillId);
      if (closed) return;
      render(skill);
    } catch (error) {
      if (closed) return;
      showLoadError(error);
    }
  };

  const changed = (): void => options.onChanged?.();

  function openEditForm(skill: SkillDetail): void {
    const form = document.createElement('form');
    form.noValidate = true;
    const inputs: Record<string, HTMLInputElement | HTMLTextAreaElement> = {};
    const addField = (
      name: string,
      labelText: string,
      value: string,
      element: HTMLInputElement | HTMLTextAreaElement
    ): void => {
      const wrapper = document.createElement('div');
      wrapper.className = 'mb-3';
      const label = document.createElement('label');
      element.id = `skill-edit-${name}`;
      label.htmlFor = element.id;
      label.className = 'block text-sm font-medium text-ink-2 dark:text-ink mb-1';
      label.textContent = labelText;
      element.value = value;
      element.className =
        'w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-base text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-focus';
      inputs[name] = element;
      wrapper.append(label, element);
      form.appendChild(wrapper);
    };
    addField('title', t('skills.edit.titleLabel'), skill.title, document.createElement('input'));
    addField(
      'category',
      t('skills.edit.categoryLabel'),
      skill.category,
      document.createElement('input')
    );
    addField(
      'tags',
      t('skills.edit.tagsLabel'),
      skill.tags.join(', '),
      document.createElement('input')
    );
    addField('note', t('skills.edit.noteLabel'), skill.note, document.createElement('textarea'));

    const favoriteWrapper = document.createElement('label');
    favoriteWrapper.className = 'flex items-center gap-2 mb-3 text-sm text-ink-2 dark:text-ink';
    const favorite = document.createElement('input');
    favorite.type = 'checkbox';
    favorite.checked = Boolean(skill.favorite);
    favoriteWrapper.append(favorite, document.createTextNode(t('skills.edit.favoriteLabel')));
    form.appendChild(favoriteWrapper);

    form.appendChild(paragraph(t('skills.edit.metadataOnlyHint'), 'text-xs text-muted-ink mb-3'));

    const status = paragraph(
      '',
      'skill-edit-status text-sm text-danger dark:text-danger mb-3 hidden'
    );
    status.setAttribute('role', 'alert');
    form.appendChild(status);

    const buttons = document.createElement('div');
    buttons.className = 'flex justify-end gap-2';
    const cancel = button(t('skills.edit.cancel'), BUTTON_CANCEL);
    const save = button(t('skills.edit.save'), BUTTON_SUBMIT);
    save.type = 'submit';
    buttons.append(cancel, save);
    form.appendChild(buttons);

    const modal = createModal({
      title: t('skills.edit.title'),
      content: form,
      size: 'md',
      className: SKILL_MODAL_CLASS,
    });
    const dispose = (): void => {
      modal.close();
      modal.element.remove();
    };
    cancel.addEventListener('click', dispose);

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const title = (inputs['title'] as HTMLInputElement).value.trim();
      if (title === '') {
        status.textContent = t('skills.edit.error');
        status.classList.remove('hidden');
        return;
      }
      const category = (inputs['category'] as HTMLInputElement).value.trim();
      const changes: SkillUpdate = {
        title,
        category: category === '' ? null : category,
        tags: splitTags((inputs['tags'] as HTMLInputElement).value),
        note: (inputs['note'] as HTMLTextAreaElement).value,
        favorite: favorite.checked,
      };
      save.disabled = true;
      void updateSkill(skill.id, changes)
        .then((updated) => {
          dispose();
          showNotification(t('skills.edit.saved'), 'success');
          render(updated);
          changed();
        })
        .catch(() => {
          status.textContent = t('skills.edit.error');
          status.classList.remove('hidden');
          save.disabled = false;
        });
    });

    document.body.appendChild(modal.element);
    modal.open();
  }

  async function confirmAndDelete(skill: SkillDetail): Promise<void> {
    // Backend moves skills to Trash (TrashService.stage_move), never hard-deletes.
    const confirmed = await confirmAsync({
      title: t('skills.delete.trashTitle'),
      message: t('skills.delete.trashMessage', {
        title: skill.title,
        interpolation: { escapeValue: false },
      }),
      confirmLabel: t('trash.move'),
      cancelLabel: t('skills.edit.cancel'),
    });
    if (!confirmed) return;
    try {
      const operationId = await deleteSkill(skill.id);
      notifyTrashMove(operationId, changed);
      close();
      changed();
    } catch {
      showNotification(t('skills.delete.error'), 'error');
    }
  }

  const toggleFavorite = (next: boolean): Promise<boolean | null> => {
    if (!latestSkill) return Promise.resolve(null);
    const skillRef = latestSkill;
    return setFavorite(
      String(skillRef.id),
      'skill',
      (fav) => {
        skillRef.favorite = fav;
      },
      { before: Boolean(skillRef.favorite), target: next }
    ).then((stored) => {
      changed();
      return stored;
    });
  };

  function switchTab(tab: SkillTab, focusTab = false): void {
    if (!loadedSkill || !latestSkill) return;
    if (activeTab === 'versions' && tab !== 'versions') {
      cachedVersions = null;
    }
    activeTab = tab;
    closeMenu();
    renderShell(latestSkill);
    if (focusTab) {
      panel.querySelector<HTMLButtonElement>(`#skill-tab-${tab}`)?.focus();
    }
  }

  function render(skill: SkillDetail): void {
    disposeVersions?.();
    disposeVersions = null;
    versionsHandle = null;
    cachedVersions = null;
    versionCountLoaded = null;
    latestSkill = skill;
    loadedSkill = true;
    selectedVersionIsCurrent = true;
    renderShell(skill);
    // Preload only the version list so the 版本历史 tab count is visible up front;
    // the version tree/detail is mounted lazily when the tab is chosen.
    if (window.matchMedia && !window.matchMedia('(min-width: 768px)').matches) return;
    void listSkillVersions(skill.id)
      .then((list) => {
        if (closed || !latestSkill || latestSkill.id !== skill.id) return;
        cachedVersions = list;
        versionCountLoaded = list.length;
        const countEl = panel.querySelector('.skill-tab-count-versions');
        if (countEl) countEl.textContent = String(list.length);
        else {
          const tabBtn = panel.querySelector('#skill-tab-versions');
          if (tabBtn) {
            const pillNode = el(
              'span',
              'ml-0.5 rounded bg-raised px-1.5 py-0.5 text-xs leading-none text-muted-ink skill-tab-count-versions dark:text-muted-ink',
              String(list.length)
            );
            tabBtn.appendChild(pillNode);
          }
        }
      })
      .catch(() => {
        // Count stays hidden until the tab is opened and retried there.
      });
    overlay.setAttribute('aria-label', skill.title);
    closeButton.focus();
  }

  function syncHeaderDownloadEmphasis(skill: SkillDetail): void {
    const dl = panel.querySelector<HTMLAnchorElement>('a.skill-download-btn');
    if (!dl) return;
    const historical =
      activeTab === 'versions' && !selectedVersionIsCurrent && skill.current_version_number != null;
    dl.className = `${historical ? BUTTON_SECONDARY : BUTTON_PRIMARY} skill-download-btn no-underline`;
  }

  function renderHeader(skill: SkillDetail): HTMLElement {
    const header = el(
      'header',
      'skill-modal-head flex min-h-[68px] shrink-0 items-center gap-4 border-b border-line bg-surface px-4 py-3 md:px-6 dark:border-line dark:bg-surface'
    );

    const left = el('div', 'flex min-w-0 flex-1 items-start gap-3');
    const iconWrap = el(
      'div',
      'mt-0.5 hidden h-9 w-9 shrink-0 items-center justify-center rounded-card bg-raised text-ink-2 sm:flex dark:bg-raised dark:text-ink-2'
    );
    iconWrap.appendChild(createSkillIcon('box', 'h-5 w-5'));

    const center = el('div', 'min-w-0 flex-1');
    const titleRow = el('div', 'flex min-w-0 flex-nowrap items-center gap-2');
    const heading = el(
      'h2',
      'skill-title min-w-0 truncate text-xl font-semibold leading-tight text-ink md:text-2xl dark:text-ink'
    );
    heading.id = `skill-detail-title-${skill.id}`;
    heading.title = skill.title;
    heading.textContent = skill.title;
    overlay.setAttribute('aria-labelledby', heading.id);

    const kindBadge = createTypeBadge('skill');
    kindBadge.classList.add('shrink-0');
    titleRow.append(heading, kindBadge);

    const versionBadge = createVersionBadge(skill.current_version_number);
    versionBadge.classList.add('version-badge-pill', 'shrink-0');
    titleRow.appendChild(versionBadge);

    if (itemPermissions(skill).isOwner) {
      const fav = createFavoriteControl(String(skill.id), Boolean(skill.favorite), toggleFavorite);
      fav.classList.add(
        'skill-favorite-btn',
        'h-7',
        'w-7',
        'rounded-control',
        '!border-0',
        '!bg-transparent',
        '!p-0'
      );
      titleRow.appendChild(fav);
    }
    center.appendChild(titleRow);

    const sub = el(
      'div',
      'skill-header-sub mt-1 flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-ink dark:text-muted-ink'
    );
    const monoId = el('span', 'truncate font-mono', skill.skill_identifier);
    monoId.title = skill.skill_identifier;
    sub.append(
      monoId,
      el('span', undefined, '·'),
      el(
        'span',
        'shrink-0 whitespace-nowrap',
        t('skills.detail.files', { count: skill.file_count })
      ),
      el('span', undefined, '·'),
      el('span', 'shrink-0 whitespace-nowrap', formatBytes(skill.total_bytes))
    );
    const updated = formatSkillTimestamp(skill.updated_at ?? skill.created_at);
    if (updated) {
      const timeSpan = el(
        'span',
        'shrink-0 whitespace-nowrap',
        t('skills.detail.updatedAt', { time: updated.relative })
      );
      timeSpan.title = updated.full;
      sub.append(el('span', undefined, '·'), timeSpan);
    }
    center.appendChild(sub);
    left.append(iconWrap, center);

    const actions = el('div', 'skill-header-actions flex shrink-0 flex-nowrap items-center gap-2');
    const download = document.createElement('a');
    download.href = downloadSkillUrl(skill.id);
    download.className = `${BUTTON_PRIMARY} skill-download-btn no-underline`;
    download.setAttribute('aria-label', t('skills.download.aria'));
    download.setAttribute('download', '');
    download.append(
      createSkillIcon('download', 'h-3.5 w-3.5'),
      document.createTextNode(t('skills.download.button'))
    );
    actions.appendChild(download);

    const manageWrap = el('div', 'skill-manage-wrap relative');
    const manageBtn = button('', 'skill-manage-btn ' + BUTTON_SECONDARY);
    manageBtn.id = 'skill-manage-btn';
    manageBtn.setAttribute('aria-haspopup', 'menu');
    manageBtn.setAttribute('aria-expanded', String(menuOpen));
    manageBtn.setAttribute('aria-controls', 'skill-manage-menu');
    manageBtn.append(
      document.createTextNode(t('skills.detail.managing')),
      createSkillIcon('chevronDown', 'h-3.5 w-3.5')
    );
    manageBtn.addEventListener('click', () => {
      if (menuOpen) {
        closeMenu();
      } else {
        renderManageMenu(manageWrap, skill);
      }
    });
    manageBtn.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (!menuOpen) renderManageMenu(manageWrap, skill);
        panel.querySelector<HTMLButtonElement>('#skill-manage-menu [role="menuitem"]')?.focus();
      }
    });
    manageWrap.appendChild(manageBtn);
    if (menuOpen) renderManageMenu(manageWrap, skill);

    actions.append(manageWrap, closeButton);
    header.append(left, actions);
    return header;
  }

  function renderManageMenu(container: HTMLElement, skill: SkillDetail): void {
    container.querySelector('#skill-manage-menu')?.remove();
    menuOpen = true;
    panel
      .querySelector<HTMLButtonElement>('#skill-manage-btn')
      ?.setAttribute('aria-expanded', 'true');
    const menu = el(
      'div',
      'skill-manage-menu absolute right-0 top-full z-50 mt-1 w-52 rounded-card border border-line bg-surface p-1 shadow-popover dark:border-line dark:bg-surface'
    );
    menu.id = 'skill-manage-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', t('skills.detail.managing'));

    const itemCls =
      'flex w-full items-center gap-2 rounded-control px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-raised dark:text-ink dark:hover:bg-raised';
    const addItem = (
      label: string,
      icon: Parameters<typeof createSkillIcon>[0],
      cls: string,
      onClick: () => void,
      extraClass = ''
    ): void => {
      const item = button('', cls + ' ' + extraClass);
      item.setAttribute('role', 'menuitem');
      item.append(createSkillIcon(icon, 'h-3.5 w-3.5'), document.createTextNode(label));
      item.addEventListener('click', () => {
        closeMenu(true);
        onClick();
      });
      menu.appendChild(item);
    };

    addItem(t('skills.edit.button'), 'edit', itemCls, () => openEditForm(skill), 'skill-edit-btn');
    addItem(
      t('skills.replace.button'),
      'upload',
      itemCls,
      () =>
        openSkillReplaceDialog(skill.id, (updated) => {
          render(updated);
          changed();
        }),
      'skill-replace-btn'
    );
    menu.appendChild(el('div', 'my-1 h-px bg-line dark:bg-line'));
    addItem(
      t('trash.move'),
      'trash',
      itemCls + ' !text-danger dark:!text-danger',
      () => void confirmAndDelete(skill),
      'skill-delete-btn'
    );

    menu.addEventListener('keydown', (event) => {
      const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        items[(idx + 1) % items.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        items[(idx - 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }
    });

    container.appendChild(menu);
  }

  function renderTabs(skill: SkillDetail): HTMLElement {
    const bar = el(
      'div',
      'skill-tabs-bar flex min-h-[44px] shrink-0 items-center justify-between gap-4 overflow-x-auto border-b border-line bg-surface px-4 md:px-6 dark:border-line dark:bg-surface'
    );
    const left = el('div', 'flex h-11 shrink-0 items-stretch gap-5 md:gap-6');
    left.setAttribute('role', 'tablist');
    left.setAttribute('aria-label', t('skills.detail.tablistLabel'));

    const tabs: Array<{
      id: SkillTab;
      label: string;
      count?: number | null;
      extraCls: string;
    }> = [
      {
        id: 'overview',
        label: t('skills.detail.tabOverview'),
        count:
          !warningDismissed && skill.format_warnings.length > 0
            ? skill.format_warnings.length
            : null,
        extraCls: 'skill-tab-overview',
      },
      {
        id: 'files',
        label: t('skills.detail.tabFiles'),
        count: skill.file_count,
        extraCls: 'skill-tab-files',
      },
      {
        id: 'versions',
        label: t('skills.versions.heading'),
        count: versionCountLoaded,
        extraCls: 'skill-tab-versions',
      },
    ];

    const tabButtons: HTMLButtonElement[] = [];
    for (const item of tabs) {
      const selected = activeTab === item.id;
      const btn = button(
        '',
        `skill-tab tab-btn ${item.extraCls} relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-0.5 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          selected
            ? 'text-ink font-semibold dark:text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-accent-solid'
            : 'text-muted-ink hover:text-ink dark:text-muted-ink dark:hover:text-ink'
        }`
      );
      btn.id = `skill-tab-${item.id}`;
      btn.dataset['tab'] = item.id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(selected));
      btn.setAttribute('aria-controls', `skill-panel-${item.id}`);
      btn.tabIndex = selected ? 0 : -1;
      btn.appendChild(document.createTextNode(item.label));
      if (item.count !== null && item.count !== undefined) {
        const count = el(
          'span',
          `ml-0.5 rounded px-1.5 py-0.5 text-xs leading-none ${
            selected
              ? 'bg-accent-soft text-accent dark:bg-accent-soft dark:text-accent'
              : 'bg-raised text-muted-ink dark:bg-raised dark:text-muted-ink'
          }`,
          String(item.count)
        );
        count.classList.add(`skill-tab-count-${item.id}`);
        btn.appendChild(count);
      }
      btn.addEventListener('click', () => switchTab(item.id, true));
      btn.addEventListener('keydown', (event) => {
        const idx = tabButtons.indexOf(btn);
        let nextIdx: number | null = null;
        if (event.key === 'ArrowRight') nextIdx = (idx + 1) % tabButtons.length;
        else if (event.key === 'ArrowLeft')
          nextIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
        else if (event.key === 'Home') nextIdx = 0;
        else if (event.key === 'End') nextIdx = tabButtons.length - 1;
        if (nextIdx !== null) {
          event.preventDefault();
          switchTab(tabs[nextIdx]?.id ?? 'files', true);
        }
      });
      tabButtons.push(btn);
      left.appendChild(btn);
    }

    const right = el(
      'div',
      'tabs-right hidden min-w-0 items-center gap-3 text-xs text-muted-ink md:flex dark:text-muted-ink'
    );
    if (activeTab === 'overview') {
      if (!warningDismissed && skill.format_warnings.length > 0) {
        const link = button(
          t('skills.detail.warningCountLink', { count: skill.format_warnings.length }),
          'jump-notice-btn min-h-0 shrink-0 bg-transparent px-1 py-1 text-xs text-warning hover:underline dark:text-warning'
        );
        link.addEventListener('click', () => {
          warningDismissed = false;
          warningExpanded = true;
          renderShell(skill);
        });
        right.appendChild(link);
      }
    } else if (activeTab === 'files') {
      const input = el(
        'input',
        'file-filter-input h-8 w-44 rounded-control border border-line-strong bg-surface px-2.5 text-xs text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:border-line-strong dark:bg-surface dark:text-ink'
      );
      input.type = 'search';
      input.placeholder = t('skills.detail.filterFilesPlaceholder');
      input.setAttribute('aria-label', t('skills.detail.filterFilesLabel'));
      input.value = fileQuery;
      input.addEventListener('input', () => {
        fileQuery = input.value;
        repaintFilesTree?.();
      });
      right.appendChild(input);
    } else {
      const hint = el(
        'span',
        'tabs-note max-w-[240px] truncate text-xs text-muted-ink dark:text-muted-ink'
      );
      hint.title = t('skills.versions.description');
      hint.textContent = t('skills.versions.shortHint');
      const input = el(
        'input',
        'h-8 w-40 rounded-control border border-line-strong bg-surface px-2.5 text-xs text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:border-line-strong dark:bg-surface dark:text-ink'
      );
      input.type = 'search';
      input.placeholder = t('skills.versions.searchMessagePlaceholder');
      input.setAttribute('aria-label', t('skills.versions.searchMessageLabel'));
      input.value = versionQuery;
      input.addEventListener('input', () => {
        versionQuery = input.value;
        versionsHandle?.setFilter(versionQuery);
      });
      right.append(hint, input);
    }

    bar.append(left, right);
    return bar;
  }

  function renderOverviewTab(skill: SkillDetail): HTMLElement {
    const wrap = el('div', 'skill-overview-tab mx-auto w-full max-w-5xl px-4 py-5 md:px-6');

    if (skill.format_warnings.length > 0 && !warningDismissed) {
      const lines = describeWarnings(skill.format_warnings);
      const box = el(
        'div',
        'skill-warnings mb-5 overflow-hidden rounded-control border border-warning/25 bg-warning-soft text-xs text-warning dark:border-warning/30 dark:text-warning'
      );
      box.setAttribute('role', 'region');
      box.setAttribute('aria-label', t('skills.detail.warnings'));

      const barRow = el('div', 'flex min-h-[36px] flex-wrap items-center gap-2 px-3 py-1.5');
      const iconWrap = el('span', 'shrink-0');
      iconWrap.appendChild(createSkillIcon('warning', 'h-4 w-4'));
      const summaryText = el('span', 'min-w-0 flex-1 text-[13px] text-warning');
      summaryText.textContent = `${lines[0] ?? ''} ${t('skills.detail.warningNonBlocking')}`;

      const detailList = el(
        'ul',
        'skill-warning-detail m-0 list-disc space-y-1 px-4 pb-3 pl-9 text-xs leading-relaxed text-ink-2 dark:text-ink-2'
      );
      detailList.id = 'skill-warning-detail';
      detailList.hidden = !warningExpanded;
      for (const line of lines) {
        detailList.appendChild(el('li', undefined, line));
      }

      const toggleBtn = button(
        '',
        'warning-toggle inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs font-medium text-warning hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent'
      );
      toggleBtn.appendChild(
        el(
          'span',
          'warning-toggle-label',
          warningExpanded ? t('skills.detail.collapse') : t('skills.detail.viewDetails')
        )
      );
      toggleBtn.setAttribute('aria-expanded', String(warningExpanded));
      toggleBtn.setAttribute('aria-controls', 'skill-warning-detail');
      toggleBtn.appendChild(
        createSkillIcon(
          'chevronDown',
          `h-3.5 w-3.5 transition-transform ${warningExpanded ? 'rotate-180' : ''}`
        )
      );
      toggleBtn.addEventListener('click', () => {
        warningExpanded = !warningExpanded;
        toggleBtn.setAttribute('aria-expanded', String(warningExpanded));
        const labelSpan = toggleBtn.querySelector('.warning-toggle-label');
        if (labelSpan) {
          labelSpan.textContent = warningExpanded
            ? t('skills.detail.collapse')
            : t('skills.detail.viewDetails');
        }
        detailList.hidden = !warningExpanded;
      });

      const hideBtn = iconButton(
        t('skills.detail.hideWarning'),
        t('skills.detail.hideWarningTitle'),
        'close',
        'warning-hide inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-control text-warning hover:bg-warning/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent'
      );
      hideBtn.addEventListener('click', () => {
        warningDismissed = true;
        renderShell(skill);
      });

      barRow.append(iconWrap, summaryText, toggleBtn, hideBtn);
      box.append(barRow, detailList);
      wrap.appendChild(box);
    }

    const meta = el(
      'dl',
      'skill-meta grid grid-cols-1 gap-x-6 gap-y-4 border-b border-line pb-5 sm:grid-cols-2 lg:grid-cols-3 dark:border-line'
    );
    const addMeta = (labelText: string, build: (dd: HTMLElement) => void): void => {
      const item = el('div', 'min-w-0');
      item.appendChild(el('dt', 'mb-1 text-xs text-muted-ink dark:text-muted-ink', labelText));
      const dd = el('dd', 'm-0 flex flex-wrap items-center gap-1.5 text-sm text-ink dark:text-ink');
      build(dd);
      item.appendChild(dd);
      meta.appendChild(item);
    };

    addMeta(t('skills.detail.identifier'), (dd) => {
      dd.classList.add('font-mono', 'break-all', 'text-[13px]');
      dd.textContent = skill.skill_identifier;
    });
    addMeta(t('skills.detail.category'), (dd) => {
      dd.textContent = skill.category || t('skills.detail.uncategorized');
    });
    addMeta(t('skills.detail.currentVersionLabel'), (dd) => {
      if (skill.current_version_number != null) {
        const badge = createVersionBadge(skill.current_version_number);
        badge.classList.add('rounded-md');
        dd.appendChild(badge);
        dd.appendChild(
          el(
            'span',
            'text-xs text-muted-ink dark:text-muted-ink',
            t('skills.versions.currentVersionTag')
          )
        );
      } else {
        dd.textContent = t('skills.versions.unversioned');
      }
    });
    addMeta(t('skills.detail.tags'), (dd) => {
      if (skill.tags.length === 0) {
        dd.classList.add('text-muted-ink');
        dd.textContent = '—';
      } else {
        for (const tag of skill.tags) {
          dd.appendChild(
            el(
              'span',
              'rounded-md border border-line bg-raised px-2 py-0.5 text-xs text-ink-2 dark:border-line dark:text-ink-2',
              tag
            )
          );
        }
      }
    });
    addMeta(t('skills.detail.filesHeading'), (dd) => {
      dd.textContent = `${t('skills.detail.files', { count: skill.file_count })} · ${t('skills.detail.totalSize', { size: formatBytes(skill.total_bytes) })}`;
    });

    wrap.appendChild(meta);

    if (skill.note && skill.note.trim() !== '') {
      wrap.appendChild(
        el(
          'h3',
          'mb-2 mt-5 text-base font-semibold text-ink dark:text-ink',
          t('skills.detail.note')
        )
      );
      wrap.appendChild(
        paragraph(
          skill.note,
          'skill-note m-0 whitespace-pre-wrap text-sm leading-relaxed text-ink-2 dark:text-ink-2'
        )
      );
    }

    if (skill.description) {
      wrap.appendChild(
        el(
          'h3',
          'mb-2 mt-5 text-base font-semibold text-ink dark:text-ink',
          t('skills.detail.descriptionLabel')
        )
      );
      wrap.appendChild(
        paragraph(
          skill.description,
          'skill-description m-0 max-w-[76ch] text-sm leading-relaxed text-ink-2 dark:text-ink-2'
        )
      );
    }

    const skillMd = skill.files.find((f) => f.path === 'SKILL.md');
    wrap.appendChild(
      el(
        'h3',
        'mb-2 mt-6 text-base font-semibold text-ink dark:text-ink',
        t('skills.detail.instructions')
      )
    );

    if (!skillMd) {
      wrap.appendChild(
        paragraph(t('skills.detail.noSkillMd'), 'm-0 text-sm text-muted-ink dark:text-muted-ink')
      );
    } else {
      const box = el(
        'div',
        'skill-excerpt-box overflow-hidden rounded-card border border-line bg-surface dark:border-line dark:bg-surface'
      );
      const inner = el(
        'div',
        'skill-instructions skill-excerpt relative max-h-[280px] overflow-hidden px-5 py-4 text-base text-ink-2 dark:text-ink-2'
      );
      // eslint-disable-next-line no-restricted-properties -- instructions_html is sanitised server-side (markdown-it with raw HTML off, then nh3 allow-list)
      inner.innerHTML = html`${raw(skill.instructions_html)}`;
      box.appendChild(inner);

      const foot = el(
        'div',
        'relative flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-4 py-2.5 text-xs text-muted-ink dark:border-line dark:bg-surface dark:text-muted-ink'
      );
      foot.appendChild(
        el('span', undefined, t('skills.detail.skillMdSize', { size: formatBytes(skillMd.size) }))
      );
      const openFull = button(
        t('skills.detail.openFullSkillMd'),
        BUTTON_SECONDARY + ' open-full-skill-btn'
      );
      openFull.addEventListener('click', () => {
        fileQuery = '';
        selectedFilePath = 'SKILL.md';
        switchTab('files');
      });
      foot.appendChild(openFull);
      box.appendChild(foot);
      wrap.appendChild(box);
    }

    return wrap;
  }

  function renderFilesTab(shell: HTMLElement, skill: SkillDetail): void {
    shell.className =
      'skill-modal-body relative flex min-h-0 flex-1 overflow-hidden bg-surface dark:bg-surface';
    const section = el(
      'section',
      'skill-files-section skill-tab-panel flex h-full min-h-0 w-full flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden'
    );
    section.id = 'skill-panel-files';
    section.setAttribute('role', 'tabpanel');
    section.setAttribute('aria-labelledby', 'skill-tab-files');

    if (skill.files.length === 0) {
      const empty = el(
        'div',
        'flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center'
      );
      empty.appendChild(createSkillIcon('folder', 'h-8 w-8 text-muted-ink'));
      empty.appendChild(
        el(
          'h3',
          'm-0 text-base font-semibold text-ink dark:text-ink',
          t('skills.detail.noFilesTitle')
        )
      );
      empty.appendChild(
        el(
          'p',
          'm-0 max-w-sm text-xs text-muted-ink dark:text-muted-ink',
          t('skills.detail.noFilesHint')
        )
      );
      const acts = el('div', 'mt-2 flex flex-wrap justify-center gap-2');
      const dl = document.createElement('a');
      dl.href = downloadSkillUrl(skill.id);
      dl.setAttribute('download', '');
      dl.className = BUTTON_PRIMARY + ' no-underline';
      dl.textContent = t('skills.download.button');
      const replace = button(t('skills.replace.button'), BUTTON_SECONDARY);
      replace.addEventListener('click', () =>
        openSkillReplaceDialog(skill.id, (updated) => {
          render(updated);
          changed();
        })
      );
      acts.append(dl, replace);
      empty.appendChild(acts);
      section.appendChild(empty);
      shell.appendChild(section);
      return;
    }

    const treePane = el(
      'div',
      'skill-tree-pane flex w-full shrink-0 flex-col border-b border-line bg-surface max-h-[36dvh] md:max-h-none md:h-full md:w-[240px] lg:w-[260px] md:border-b-0 md:border-r dark:border-line dark:bg-surface'
    );
    const treeHead = el(
      'div',
      'flex h-9 shrink-0 items-center justify-between border-b border-line px-3 text-xs text-muted-ink dark:border-line dark:text-muted-ink'
    );
    treeHead.append(
      el('span', undefined, t('skills.detail.filesHeading')),
      el(
        'span',
        'skill-tree-count',
        t('skills.detail.filesCountShort', { count: skill.files.length })
      )
    );
    const treeScroll = el('div', 'skill-tree-scroll min-h-0 flex-1 overflow-y-auto p-1.5');
    treePane.append(treeHead, treeScroll);

    const viewerPane = el(
      'div',
      'skill-viewer-pane flex min-h-[55dvh] md:min-h-0 min-w-0 flex-1 flex-col'
    );
    section.append(treePane, viewerPane);
    shell.appendChild(section);

    const viewer: FileViewerHandle = createFileViewer();
    viewerPane.appendChild(viewer.element);
    let treeHandle: FileTreeHandle | null = null;

    const showFile = (entry: SkillFileEntry): void => {
      selectedFilePath = entry.path;
      treeHandle?.select(entry.path);
      void viewer.show(skill.id, entry);
    };

    repaintFilesTree = () => {
      if (!treeScroll.isConnected) {
        repaintFilesTree = null;
        return;
      }
      treeScroll.replaceChildren();
      const query = fileQuery.trim().toLowerCase();
      const filtered = query
        ? skill.files.filter((f) => f.path.toLowerCase().includes(query))
        : skill.files;
      const countNode = treeHead.querySelector('.skill-tree-count');
      if (countNode) {
        countNode.textContent = t('skills.detail.filesCountShort', { count: filtered.length });
      }

      if (filtered.length === 0) {
        treeScroll.appendChild(
          el(
            'p',
            'px-3 py-6 text-center text-xs text-muted-ink dark:text-muted-ink',
            t('skills.detail.noMatchingFiles')
          )
        );
        return;
      }

      treeHandle = createFileTree(filtered, {
        onSelect: (path) => {
          const entry = filtered.find((f) => f.path === path);
          if (entry) showFile(entry);
        },
      });
      treeScroll.appendChild(treeHandle.element);

      if (selectedFilePath && filtered.some((f) => f.path === selectedFilePath)) {
        treeHandle.select(selectedFilePath);
      } else {
        const target = filtered.find((f) => f.path === 'SKILL.md') ?? filtered[0];
        if (target) {
          selectedFilePath = target.path;
          treeHandle.select(target.path);
          void viewer.show(skill.id, target);
        }
      }
    };

    const initialPath =
      selectedFilePath && skill.files.some((f) => f.path === selectedFilePath)
        ? selectedFilePath
        : 'SKILL.md';
    const initialEntry = skill.files.find((f) => f.path === initialPath) ?? skill.files[0];
    if (initialEntry) selectedFilePath = initialEntry.path;
    repaintFilesTree();
    if (initialEntry) void viewer.show(skill.id, initialEntry);
    void isMarkdownFile;
  }

  function renderVersionsTab(shell: HTMLElement, skill: SkillDetail): void {
    shell.className =
      'skill-modal-body relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-surface md:overflow-hidden dark:bg-surface';
    const section = el('div', 'skill-versions-section flex min-h-0 flex-1 flex-col md:flex-row');
    section.id = 'skill-panel-versions';
    section.setAttribute('role', 'tabpanel');
    section.setAttribute('aria-labelledby', 'skill-tab-versions');
    const initialList =
      cachedVersions && versionCountLoaded === cachedVersions.length ? cachedVersions : null;
    versionsHandle = createSkillVersionsPanel(skill, {
      ...(initialList ? { initialVersions: initialList } : {}),
      onRestored: (updated) => {
        cachedVersions = null;
        const versionId = latestSkill?.id ?? skill.id;
        latestSkill = updated;
        latestSkill.id = versionId;
        syncSkillMetaAfterVersionChange(updated);
        changed();
      },
      onVersionsChange: (list) => {
        versionCountLoaded = list.length;
        const countEl = panel.querySelector('.skill-tab-count-versions');
        if (countEl) countEl.textContent = String(list.length);
      },
      onSelectionChange: (_num, isCurrent) => {
        selectedVersionIsCurrent = isCurrent;
        syncHeaderDownloadEmphasis(latestSkill ?? skill);
      },
    });
    section.appendChild(versionsHandle.element);
    shell.appendChild(section);
    disposeVersions = () => {
      versionsHandle?.dispose();
      versionsHandle = null;
    };
    if (versionQuery) versionsHandle.setFilter(versionQuery);
  }

  function syncSkillMetaAfterVersionChange(updated: SkillDetail): void {
    // Refresh header pills + tab counts after restore/replace/edit while staying on current tab.
    const headerHost = panel.querySelector('.skill-modal-head');
    if (headerHost) {
      const fresh = renderHeader(latestSkill ?? updated);
      headerHost.replaceWith(fresh);
    }
    const tabCount = panel.querySelector('.skill-tab-count-files');
    if (tabCount) tabCount.textContent = String(updated.file_count);
  }

  function renderShell(skill: SkillDetail): void {
    disposeVersions?.();
    disposeVersions = null;
    versionsHandle = null;
    repaintFilesTree = null;
    panel.replaceChildren();
    panel.append(renderHeader(skill), renderTabs(skill));
    syncHeaderDownloadEmphasis(skill);
    const body = el(
      'div',
      'skill-modal-body relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-surface dark:bg-surface'
    );

    panel.appendChild(body);
    if (activeTab === 'overview') {
      body.id = 'skill-panel-overview';
      body.setAttribute('role', 'tabpanel');
      body.setAttribute('aria-labelledby', 'skill-tab-overview');
      body.appendChild(renderOverviewTab(skill));
    } else if (activeTab === 'files') {
      renderFilesTab(body, skill);
    } else {
      renderVersionsTab(body, skill);
    }
  }

  // Loading state, then the data.
  showLoading();
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
  trap.activate();
  overlay.setAttribute('aria-label', t('skills.detail.loading'));

  if (options.initial) {
    render(options.initial);
  } else {
    void reload();
  }

  return { element: overlay, close };
}
