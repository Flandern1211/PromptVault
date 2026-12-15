/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Skill content for the reading pane (011-skill-packages, #155): metadata,
 * format warnings, the rendered instructions, and the file tree beside a
 * read-only file viewer. Also the "Edit details" form.
 *
 * Only `instructions_html`, which the server has already sanitised, is ever
 * inserted as HTML (through raw()). Everything else is set with textContent.
 */

import { createModal } from '@components';
import { t } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import { html, raw } from '@/utils/safe-html';
import { updateSkill, type SkillDetail, type SkillFileEntry, type SkillUpdate } from './skill-api';
import { createFileTree } from './skill-file-tree';
import { createFileViewer } from './skill-file-viewer';
import { describeWarnings, formatBytes } from './skill-messages';
import { SKILL_MODAL_CLASS } from './skill-modal';

const BUTTON_BASE =
  'min-h-[44px] md:min-h-0 px-3 py-1.5 text-sm font-medium rounded-lg transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700';

function button(label: string, className: string): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `${BUTTON_BASE} ${className}`;
  el.textContent = label;
  return el;
}

function paragraph(text: string, className: string): HTMLParagraphElement {
  const p = document.createElement('p');
  p.className = className;
  p.textContent = text;
  return p;
}

function sectionHeading(text: string): HTMLHeadingElement {
  const heading = document.createElement('h3');
  heading.className = 'mb-2 text-lg font-semibold text-gray-900 dark:text-gray-100';
  heading.textContent = text;
  return heading;
}

function splitTags(value: string): string[] {
  return value
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '');
}

/**
 * "Edit details": title, category, tags, note and favourite. Owner only; the
 * server refuses anyone else. `onSaved` receives the updated skill.
 */
export function openSkillEditForm(
  skill: SkillDetail,
  onSaved: (updated: SkillDetail) => void
): void {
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
    label.className = 'block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1';
    label.textContent = labelText;
    element.value = value;
    element.className =
      'w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700';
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
  favoriteWrapper.className =
    'flex items-center gap-2 mb-3 text-sm text-gray-700 dark:text-gray-200';
  const favorite = document.createElement('input');
  favorite.type = 'checkbox';
  favorite.checked = Boolean(skill.favorite);
  favoriteWrapper.append(favorite, document.createTextNode(t('skills.edit.favoriteLabel')));
  form.appendChild(favoriteWrapper);

  const status = paragraph(
    '',
    'skill-edit-status text-sm text-red-700 dark:text-red-400 mb-3 hidden'
  );
  status.setAttribute('role', 'alert');
  form.appendChild(status);

  const buttons = document.createElement('div');
  buttons.className = 'flex justify-end gap-2';
  const cancel = button(t('skills.edit.cancel'), 'bg-gray-200 text-gray-900 hover:bg-gray-300');
  const save = button(t('skills.edit.save'), 'bg-blue-700 text-white hover:bg-blue-800');
  save.type = 'submit';
  buttons.append(cancel, save);
  form.appendChild(buttons);

  const modal = createModal({
    title: t('skills.edit.title'),
    closeOnBack: true,
    onClose: () => modal.element.remove(),
    content: form,
    size: 'md',
    className: SKILL_MODAL_CLASS,
  });
  const dispose = (): void => modal.close();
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
        onSaved(updated);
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

function createMeta(skill: SkillDetail): HTMLDListElement {
  const meta = document.createElement('dl');
  meta.className =
    'skill-meta mt-3 grid grid-cols-1 gap-x-6 gap-y-1 text-sm text-gray-700 dark:text-gray-200 sm:grid-cols-2';
  const addMeta = (label: string, value: string): void => {
    if (!value) return;
    const row = document.createElement('div');
    row.className = 'flex min-w-0 gap-2';
    const dt = document.createElement('dt');
    dt.className = 'shrink-0 font-medium text-gray-600 dark:text-gray-400';
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.className = 'min-w-0 [overflow-wrap:anywhere]';
    dd.textContent = value;
    row.append(dt, dd);
    meta.appendChild(row);
  };
  addMeta(t('skills.detail.identifier'), skill.skill_identifier);
  addMeta(t('skills.detail.note'), skill.note);
  addMeta(
    t('skills.detail.filesHeading'),
    `${t('skills.detail.files', { count: skill.file_count })}, ${t('skills.detail.totalSize', { size: formatBytes(skill.total_bytes) })}`
  );
  return meta;
}

function createWarnings(skill: SkillDetail): HTMLElement | null {
  if (skill.format_warnings.length === 0) return null;
  const warnings = document.createElement('div');
  warnings.className =
    'skill-warnings mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/40 dark:text-amber-100';
  const warningHeading = paragraph(t('skills.detail.warnings'), 'mb-1 font-semibold');
  const list = document.createElement('ul');
  list.className = 'list-disc pl-5';
  for (const line of describeWarnings(skill.format_warnings)) {
    const item = document.createElement('li');
    item.textContent = line;
    list.appendChild(item);
  }
  warnings.append(warningHeading, list);
  return warnings;
}

/**
 * Description, metadata, warnings, the rendered SKILL.md and the files of a
 * skill, for the body of the reading pane.
 */
export function createSkillBody(skill: SkillDetail): HTMLElement {
  const body = document.createElement('div');
  body.className = 'skill-body min-w-0';
  body.append(
    paragraph(
      skill.description || t('skills.detail.noDescription'),
      'skill-description max-w-[68ch] text-base text-gray-700 [overflow-wrap:anywhere] dark:text-gray-300'
    ),
    createMeta(skill)
  );
  const warnings = createWarnings(skill);
  if (warnings) body.appendChild(warnings);

  // Instructions: the only HTML on this page, sanitised by the server.
  const instructions = document.createElement('section');
  instructions.className =
    'mt-6 rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 lg:p-6';
  const rendered = document.createElement('div');
  rendered.className =
    'skill-instructions rendered-markdown max-w-none text-base text-gray-800 dark:text-gray-100';
  // eslint-disable-next-line no-restricted-properties -- instructions_html is sanitised server-side (markdown-it with raw HTML off, then nh3 allow-list)
  rendered.innerHTML = html`${raw(skill.instructions_html)}`;
  instructions.append(sectionHeading(t('skills.detail.instructions')), rendered);

  // Files: tree beside viewer on wide panes, stacked otherwise.
  const filesSection = document.createElement('section');
  filesSection.className = 'skill-files mt-6';
  const layout = document.createElement('div');
  layout.className = 'grid grid-cols-1 gap-4 xl:grid-cols-[minmax(12rem,1fr)_2fr]';
  const viewer = createFileViewer();
  const tree = createFileTree(skill.files, {
    onSelect: (path) => {
      const entry = skill.files.find((file: SkillFileEntry) => file.path === path);
      if (entry) void viewer.show(skill.id, entry);
    },
  });
  const treeWrapper = document.createElement('div');
  treeWrapper.className =
    'max-h-[60vh] overflow-auto rounded-lg border border-gray-200 p-2 dark:border-gray-700';
  treeWrapper.appendChild(tree.element);
  layout.append(treeWrapper, viewer.element);
  filesSection.append(sectionHeading(t('skills.detail.filesHeading')), layout);

  body.append(instructions, filesSection);

  // Start on SKILL.md, the entry point, when it is there.
  const entry = skill.files.find((file) => file.path === 'SKILL.md');
  if (entry) {
    tree.select(entry.path);
    void viewer.show(skill.id, entry);
  }
  return body;
}
