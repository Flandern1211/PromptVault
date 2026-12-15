/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * A skill in the reading pane (#155), laid out like a prompt: primary Copy
 * SKILL.md with Download .zip and Replace files beside it, and Edit details
 * and Move to Trash in the "…" menu.
 */

import { createTypeBadge } from '@/skills/skill-card';
import { downloadSkillUrl, type SkillDetail } from '@/skills/skill-api';
import { createSkillBody } from '@/skills/skill-detail';
import { t } from '@/utils/i18n';
import { itemPermissions } from './list-row';
import { createPaneMenu, type PaneMenuItem } from './pane-menu';
import {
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

export interface SkillViewHandlers {
  onBack: () => void;
  onCopy: () => void;
  onToggleFavorite: () => void;
  onEdit: () => void;
  onReplace: () => void;
  onDelete: () => void;
}

function skillMenuItems(skill: SkillDetail, handlers: SkillViewHandlers): PaneMenuItem[] {
  // Administrators may delete any skill, but only its owner edits it (FR-025).
  const items: Array<PaneMenuItem | false> = [
    skill.can_edit && {
      className: 'skill-edit-btn',
      label: t('skills.edit.button'),
      onSelect: handlers.onEdit,
    },
    itemPermissions(skill).isOwner && {
      className: 'delete-btn',
      label: t('trash.move'),
      danger: true,
      onSelect: handlers.onDelete,
    },
  ];
  return items.filter((item): item is PaneMenuItem => item !== false);
}

/** A secondary action beside Copy: icon only below `lg`, labelled from it. */
function secondaryLabel(target: HTMLElement, path: string, label: string): void {
  target.setAttribute('aria-label', label);
  target.append(icon(path, 'h-5 w-5 lg:hidden'), element('span', 'max-lg:sr-only', label));
}

/** Pinned actions of a skill: Back, favourite, Copy SKILL.md, Download, Replace and "…". */
function createSkillActions(
  skill: SkillDetail,
  viewTitle: string,
  handlers: SkillViewHandlers
): HTMLDivElement {
  const actions = element(
    'div',
    'pane-actions flex shrink-0 items-center gap-2 max-lg:sticky max-lg:top-0 max-lg:z-10 max-lg:order-first max-lg:h-15 max-lg:border-b max-lg:border-gray-200 max-lg:bg-white max-lg:px-2 max-lg:dark:border-gray-700 max-lg:dark:bg-gray-800'
  );
  actions.appendChild(backButton(viewTitle, handlers.onBack));

  if (skill.can_edit) {
    const favorite = button(
      `favorite-btn flex h-11 w-11 items-center justify-center rounded-md text-amber-600 hover:bg-gray-200 dark:text-amber-400 dark:hover:bg-gray-700 lg:h-10 lg:w-10 ${FOCUS_RING}`
    );
    favorite.dataset.id = String(skill.id);
    favorite.dataset.paneFocus = 'favorite';
    favorite.appendChild(icon(STAR_PATH, 'h-5 w-5'));
    setFavoriteState(favorite, Boolean(skill.favorite));
    favorite.addEventListener('click', handlers.onToggleFavorite);
    actions.appendChild(favorite);
  }

  // Below `lg` the bar is pinned to the bottom of the screen, as for prompts.
  const copyBar = element(
    'div',
    'pane-copy flex items-center gap-2 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:border-t max-lg:border-gray-200 max-lg:bg-white max-lg:p-4 max-lg:dark:border-gray-700 max-lg:dark:bg-gray-800'
  );
  const copy = button(`copy-btn skill-copy-btn ${PRIMARY_BUTTON} max-lg:flex-1 max-lg:text-base`);
  copy.dataset.id = String(skill.id);
  copy.dataset.paneFocus = 'copy';
  const copyLabel = element('span', '', t('skills.pane.copy'));
  copyLabel.dataset.copyLabel = 'skills.pane.copy';
  copy.append(icon(ICONS.copy, 'h-5 w-5'), copyLabel);
  copy.addEventListener('click', handlers.onCopy);

  const download = element(
    'a',
    `skill-download-btn ${GRAY_BUTTON} max-lg:w-11 max-lg:px-0 no-underline hover:no-underline`
  );
  download.href = downloadSkillUrl(skill.id);
  download.setAttribute('download', '');
  download.dataset.paneFocus = 'download';
  secondaryLabel(download, ICONS.download, t('skills.pane.download'));
  copyBar.append(copy, download);

  if (skill.can_edit) {
    const replace = button(`skill-replace-btn ${GRAY_BUTTON} max-lg:w-11 max-lg:px-0`);
    replace.dataset.paneFocus = 'replace';
    secondaryLabel(replace, ICONS.replace, t('skills.replace.button'));
    replace.addEventListener('click', handlers.onReplace);
    copyBar.appendChild(replace);
  }
  actions.appendChild(copyBar);

  const items = skillMenuItems(skill, handlers);
  if (items.length > 0) actions.appendChild(createPaneMenu(items));
  return actions;
}

/** A skill in the reading pane, laid out like a prompt (#155). */
export function createSkillView(
  skill: SkillDetail,
  viewTitle: string,
  handlers: SkillViewHandlers
): HTMLElement {
  const article = element(
    'article',
    'pane-article pane-skill mx-auto flex w-full max-w-[840px] flex-col pb-24 lg:px-10 lg:pb-10'
  );
  article.dataset.id = String(skill.id);

  const header = element(
    'div',
    'max-lg:contents lg:sticky lg:top-0 lg:z-10 lg:flex lg:flex-wrap lg:items-start lg:gap-4 lg:bg-gray-50 lg:pb-3 lg:pt-6 lg:dark:bg-gray-900'
  );
  // The title keeps room to read; the actions wrap below it in a narrow pane.
  const headingGroup = element('div', 'min-w-0 flex-1 max-lg:px-4 max-lg:pt-4 lg:min-w-64');
  headingGroup.append(
    createTypeBadge('skill'),
    heading(
      'mt-1 text-2xl font-semibold leading-tight text-gray-900 [overflow-wrap:anywhere] dark:text-gray-100',
      skill.title
    )
  );
  header.append(headingGroup, createSkillActions(skill, viewTitle, handlers));

  const updated = formatDateTime(skill.updated_at ?? skill.created_at);
  const body = element('div', 'min-w-0 px-4 lg:px-0');
  body.append(
    createLabels(skill),
    element(
      'p',
      'pane-facts mt-2 mb-4 text-sm text-gray-600 [overflow-wrap:anywhere] dark:text-gray-300',
      [
        t('skills.detail.files', { count: skill.file_count }),
        updated
          ? t('library.pane.updated', { date: updated, interpolation: { escapeValue: false } })
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    ),
    createSkillBody(skill)
  );
  article.append(header, body);
  return article;
}
