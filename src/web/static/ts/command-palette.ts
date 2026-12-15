/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Global command palette skeleton (FLA-21 §7.6): opens with Cmd/Ctrl+K or `/`,
 * searches the prompts, skills, categories and tags already on the page, and
 * offers navigation / creation actions. Search actions feed the existing
 * library search field so the palette composes with the current filters.
 */

import { t, tUnsafe } from '@/utils/i18n';

type PaletteKind = 'recent' | 'prompt' | 'skill' | 'category' | 'tag' | 'action';

interface PaletteOption {
  id: string;
  kind: PaletteKind;
  label: string;
  sub?: string;
  icon: string;
  kbd?: string;
  run: () => void;
}

interface PaletteGroup {
  key: string;
  title: string;
  options: PaletteOption[];
}

interface RecentEntry {
  label: string;
  href: string;
  kind: 'prompt' | 'skill';
}

const RECENT_KEY = 'promptvault.commandPalette.recent';
const MAX_PER_GROUP = 5;

const wiredDocuments = new WeakSet<Document>();
let activeIndex = 0;
let flatOptions: PaletteOption[] = [];
let currentQuery = '';
let lastFocus: HTMLElement | null = null;

function paletteRoot(): HTMLElement | null {
  return document.getElementById('command-palette');
}

function paletteInput(): HTMLInputElement | null {
  return document.getElementById('command-palette-input') as HTMLInputElement | null;
}

function paletteResults(): HTMLElement | null {
  return document.getElementById('command-palette-results');
}

export function isCommandPaletteOpen(): boolean {
  const root = paletteRoot();
  return !!root && !root.classList.contains('hidden');
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable === true)
  );
}

function readRecent(): RecentEntry[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is RecentEntry =>
        !!entry &&
        typeof entry === 'object' &&
        typeof (entry as RecentEntry).label === 'string' &&
        typeof (entry as RecentEntry).href === 'string' &&
        ((entry as RecentEntry).kind === 'prompt' || (entry as RecentEntry).kind === 'skill')
    );
  } catch {
    return [];
  }
}

function rememberRecent(entry: RecentEntry): void {
  try {
    const next = [entry, ...readRecent().filter((item) => item.href !== entry.href)].slice(0, 5);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Recent history is a convenience; storage may be unavailable.
  }
}

function navigate(href: string): () => void {
  return () => {
    window.location.href = href;
  };
}

function clickOrNavigate(triggerId: string, href: string): () => void {
  return () => {
    const trigger = document.getElementById(triggerId) as HTMLElement | null;
    if (trigger) {
      trigger.click();
    } else {
      window.location.href = href;
    }
  };
}

/** Feed the existing library search field, or queue the query for the library page. */
export function applyLibrarySearch(query: string, create = false): void {
  const trimmed = query.trim();
  const input = document.getElementById('search-input') as HTMLInputElement | null;
  if (input) {
    input.value = trimmed;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (create) {
      const newPrompt = document.getElementById('new-prompt-btn') as HTMLElement | null;
      newPrompt?.click();
    }
    window.setTimeout(() => input.focus(), 0);
    return;
  }
  try {
    window.sessionStorage.setItem(
      'promptvault.pendingSearch',
      JSON.stringify({ query: trimmed, create })
    );
  } catch {
    // Navigation still lands on the library even when storage is unavailable.
  }
  window.location.href = create ? '/?new=prompt' : '/';
}

interface PendingSearch {
  query?: unknown;
  create?: unknown;
}

/** Apply a pending palette search after landing on the library page. */
export function consumePendingCommandPaletteSearch(): void {
  let pending: PendingSearch | null = null;
  try {
    const raw = window.sessionStorage.getItem('promptvault.pendingSearch');
    if (!raw) return;
    window.sessionStorage.removeItem('promptvault.pendingSearch');
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') pending = parsed as PendingSearch;
  } catch {
    return;
  }
  if (!pending || typeof pending.query !== 'string' || !pending.query.trim()) return;
  applyLibrarySearch(pending.query, pending.create === true);
}

function lookupDocumentItems(query: string): PaletteGroup[] {
  const q = query.toLowerCase();
  const prompts: PaletteOption[] = [];
  const skills: PaletteOption[] = [];
  document.querySelectorAll<HTMLElement>('#prompts-list .prompt-item').forEach((row) => {
    const title = row.querySelector('.row-title')?.textContent?.trim();
    const link = row.querySelector<HTMLAnchorElement>('a.row-link');
    const href = link?.getAttribute('href');
    if (!title || !href) return;
    if (q && !title.toLowerCase().includes(q)) return;
    const kind = row.dataset.itemType === 'skill' ? 'skill' : 'prompt';
    const option: PaletteOption = {
      id: `${kind}:${href}`,
      kind,
      label: title,
      icon: kind === 'skill' ? 'skill' : 'library',
      run: navigate(href),
    };
    (kind === 'skill' ? skills : prompts).push(option);
  });
  const groups: PaletteGroup[] = [];
  if (prompts.length) {
    groups.push({
      key: 'prompts',
      title: t('commandPalette.groups.prompts'),
      options: prompts.slice(0, MAX_PER_GROUP),
    });
  }
  if (skills.length) {
    groups.push({
      key: 'skills',
      title: t('commandPalette.groups.skills'),
      options: skills.slice(0, MAX_PER_GROUP),
    });
  }
  return groups;
}

function lookupTaxonomy(query: string): PaletteGroup[] {
  const q = query.toLowerCase();
  const groups: PaletteGroup[] = [];
  const categories: PaletteOption[] = [];
  document.querySelectorAll<HTMLElement>('#categories-list li[data-category]').forEach((item) => {
    const name = item.dataset.category;
    if (!name || name === 'all') return;
    if (q && !name.toLowerCase().includes(q)) return;
    categories.push({
      id: `category:${name}`,
      kind: 'category',
      label: name,
      icon: 'folder',
      run: () => {
        const live = Array.from(
          document.querySelectorAll<HTMLElement>('#categories-list li[data-category]')
        ).find((item) => item.dataset.category === name);
        if (live) live.click();
        else window.location.href = '/';
      },
    });
  });
  const tags: PaletteOption[] = [];
  document.querySelectorAll<HTMLElement>('#tags-list li[data-tag]').forEach((item) => {
    const name = item.dataset.tag;
    if (!name || name === 'all') return;
    if (q && !name.toLowerCase().includes(q)) return;
    tags.push({
      id: `tag:${name}`,
      kind: 'tag',
      label: name,
      icon: 'tag',
      run: () => {
        const live = Array.from(
          document.querySelectorAll<HTMLElement>('#tags-list li[data-tag]')
        ).find((item) => item.dataset.tag === name);
        if (live) live.click();
        else window.location.href = '/';
      },
    });
  });
  if (categories.length) {
    groups.push({
      key: 'categories',
      title: t('commandPalette.groups.categories'),
      options: categories.slice(0, MAX_PER_GROUP),
    });
  }
  if (tags.length) {
    groups.push({
      key: 'tags',
      title: t('commandPalette.groups.tags'),
      options: tags.slice(0, MAX_PER_GROUP),
    });
  }
  return groups;
}

function actionOptions(query: string): PaletteOption[] {
  const q = query.toLowerCase();
  const has = (href: string): boolean => !!document.querySelector(`a[href="${href}"]`);
  const actions: PaletteOption[] = [
    {
      id: 'action:new-prompt',
      kind: 'action',
      label: t('nav.newPrompt'),
      icon: 'plus',
      kbd: 'N',
      run: clickOrNavigate('new-prompt-btn', '/?new=prompt'),
    },
    {
      id: 'action:import-skill',
      kind: 'action',
      label: t('nav.importSkill'),
      icon: 'skill',
      kbd: 'I',
      run: clickOrNavigate('import-skill-btn', '/?new=skill'),
    },
    {
      id: 'action:library',
      kind: 'action',
      label: t('nav.views.library'),
      icon: 'library',
      run: navigate('/'),
    },
    {
      id: 'action:favorites',
      kind: 'action',
      label: t('nav.views.favorites'),
      icon: 'star',
      run: navigate('/favorites'),
    },
    {
      id: 'action:skills',
      kind: 'action',
      label: t('nav.views.skills'),
      icon: 'skill',
      run: navigate('/skills'),
    },
    {
      id: 'action:manage-categories',
      kind: 'action',
      label: t('categories.manage'),
      icon: 'folder',
      run: navigate('/manage-categories'),
    },
    {
      id: 'action:manage-tags',
      kind: 'action',
      label: t('tags.manage'),
      icon: 'tag',
      run: navigate('/manage-tags'),
    },
    {
      id: 'action:import-export',
      kind: 'action',
      label: t('nav.importExport'),
      icon: 'swap',
      run: navigate('/import-export'),
    },
    {
      id: 'action:backups',
      kind: 'action',
      label: t('nav.backupManagement'),
      icon: 'db',
      run: navigate('/backup-management'),
    },
    {
      id: 'action:toggle-theme',
      kind: 'action',
      label: t('nav.toggleTheme'),
      icon: 'moon',
      kbd: 'T',
      run: () => {
        (document.getElementById('theme-toggle') as HTMLElement | null)?.click();
      },
    },
  ];
  if (has('/shared')) {
    actions.splice(4, 0, {
      id: 'action:shared',
      kind: 'action',
      label: t('nav.views.sharedWithMe'),
      icon: 'inbox',
      run: navigate('/shared'),
    });
  }
  if (has('/auth/profile')) {
    actions.push({
      id: 'action:profile',
      kind: 'action',
      label: t('nav.profile'),
      icon: 'user',
      run: navigate('/auth/profile'),
    });
  }
  return actions.filter((option) => !q || option.label.toLowerCase().includes(q));
}

/** Build the grouped results for `query` from the live page and the action list. */
export function buildPaletteGroups(query: string): PaletteGroup[] {
  const trimmed = query.trim();
  if (!trimmed) {
    const groups: PaletteGroup[] = [];
    const recent = readRecent().map<PaletteOption>((entry) => ({
      id: `recent:${entry.href}`,
      kind: 'recent',
      label: entry.label,
      icon: entry.kind === 'skill' ? 'skill' : 'library',
      run: () => {
        rememberRecent(entry);
        window.location.href = entry.href;
      },
    }));
    if (recent.length) {
      groups.push({
        key: 'recent',
        title: t('commandPalette.groups.recent'),
        options: recent,
      });
    }
    groups.push({
      key: 'actions',
      title: t('commandPalette.groups.actions'),
      options: actionOptions(''),
    });
    return groups;
  }

  const groups: PaletteGroup[] = [];
  const searchOption: PaletteOption = {
    id: 'action:search-all',
    kind: 'action',
    label: t('commandPalette.searchAll', { query: trimmed }),
    icon: 'search',
    kbd: '↵',
    run: () => {
      closeCommandPalette();
      applyLibrarySearch(trimmed);
    },
  };
  const documentGroups = lookupDocumentItems(trimmed);
  const taxonomyGroups = lookupTaxonomy(trimmed);
  const actions = actionOptions(trimmed);
  groups.push(...documentGroups, ...taxonomyGroups);
  if (actions.length) {
    groups.push({
      key: 'actions',
      title: t('commandPalette.groups.actions'),
      options: actions.slice(0, MAX_PER_GROUP),
    });
  }
  groups.push({
    key: 'search',
    title: t('commandPalette.groups.search'),
    options: [searchOption],
  });
  return groups;
}

function iconSvg(name: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'h-4 w-4 shrink-0 text-muted-ink');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#shell-icon-${name}`);
  svg.appendChild(use);
  return svg;
}

function selectIndex(index: number): void {
  if (!flatOptions.length) {
    activeIndex = 0;
    return;
  }
  activeIndex = ((index % flatOptions.length) + flatOptions.length) % flatOptions.length;
  const results = paletteResults();
  if (!results) return;
  results.querySelectorAll<HTMLElement>('[role="option"]').forEach((option) => {
    const selected = Number(option.dataset.index) === activeIndex;
    option.setAttribute('aria-selected', String(selected));
    option.classList.toggle('bg-accent-soft', selected);
    if (selected && typeof option.scrollIntoView === 'function') {
      option.scrollIntoView({ block: 'nearest' });
    }
  });
  paletteInput()?.setAttribute(
    'aria-activedescendant',
    flatOptions[activeIndex] ? `command-palette-opt-${activeIndex}` : ''
  );
}

function groupHeading(text: string): HTMLElement {
  const heading = document.createElement('div');
  heading.className =
    'px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-ink';
  heading.textContent = text;
  return heading;
}

function optionButton(option: PaletteOption, index: number): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = `command-palette-opt-${index}`;
  button.dataset.index = String(index);
  button.setAttribute('role', 'option');
  button.setAttribute('aria-selected', 'false');
  button.className =
    'command-palette-option flex min-h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-left text-sm text-ink hover:bg-hover';
  button.appendChild(iconSvg(option.icon));
  const label = document.createElement('span');
  label.className = 'min-w-0 flex-1 truncate';
  label.textContent = option.label;
  button.appendChild(label);
  if (option.kbd) {
    const kbd = document.createElement('kbd');
    kbd.className =
      'rounded border border-line bg-canvas px-1 font-sans text-[10px] leading-4 text-muted-ink';
    kbd.textContent = option.kbd;
    button.appendChild(kbd);
  }
  button.addEventListener('click', () => runOption(option));
  return button;
}

function emptyState(query: string): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'flex flex-col items-start gap-2 px-3 py-4';
  const message = document.createElement('p');
  message.className = 'text-sm text-ink';
  message.textContent = t('commandPalette.empty', { query });
  wrapper.appendChild(message);
  const hint = document.createElement('p');
  hint.className = 'text-xs text-muted-ink';
  hint.textContent = t('commandPalette.emptyHint');
  wrapper.appendChild(hint);
  const create = document.createElement('button');
  create.type = 'button';
  create.className =
    'flex min-h-9 w-full items-center gap-2 rounded-control bg-accent-soft px-2.5 text-left text-sm font-medium text-accent hover:bg-accent-tint focus-ring';
  create.appendChild(iconSvg('plus'));
  const label = document.createElement('span');
  label.textContent = t('commandPalette.create', { query });
  create.appendChild(label);
  create.addEventListener('click', () => {
    closeCommandPalette();
    applyLibrarySearch(query, true);
  });
  wrapper.appendChild(create);
  return wrapper;
}

function renderPalette(): void {
  const results = paletteResults();
  if (!results) return;
  const query = currentQuery;
  const trimmed = query.trim();
  let groups = buildPaletteGroups(query);
  // When the only hit is the fallback search action, show the empty state.
  if (trimmed && groups.every((group) => group.key === 'search')) {
    groups = [];
  }
  flatOptions = groups.flatMap((group) => group.options);
  results.textContent = '';
  if (!flatOptions.length) {
    results.appendChild(emptyState(trimmed));
    paletteInput()?.setAttribute('aria-activedescendant', '');
    return;
  }
  activeIndex = Math.min(activeIndex, flatOptions.length - 1);
  let index = 0;
  for (const group of groups) {
    results.appendChild(groupHeading(group.title));
    for (const option of group.options) {
      results.appendChild(optionButton(option, index));
      index += 1;
    }
  }
  selectIndex(activeIndex);
}

function runOption(option: PaletteOption): void {
  closeCommandPalette();
  if (option.kind === 'prompt' || option.kind === 'skill') {
    const href = option.id.slice(option.id.indexOf(':') + 1);
    rememberRecent({ label: option.label, href, kind: option.kind });
  }
  option.run();
}

export function openCommandPalette(initialQuery = ''): void {
  const root = paletteRoot();
  const input = paletteInput();
  if (!root || !input) return;
  if (isCommandPaletteOpen()) {
    input.focus();
    return;
  }
  lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  root.classList.remove('hidden');
  root.classList.add('flex');
  currentQuery = initialQuery;
  input.value = initialQuery;
  activeIndex = 0;
  renderPalette();
  window.setTimeout(() => {
    input.focus();
    input.select();
  }, 0);
  document.dispatchEvent(new CustomEvent('command-palette-opened'));
}

export function closeCommandPalette(): void {
  const root = paletteRoot();
  if (!root || !isCommandPaletteOpen()) return;
  root.classList.add('hidden');
  root.classList.remove('flex');
  const trigger = lastFocus && document.contains(lastFocus) ? lastFocus : null;
  lastFocus = null;
  if (trigger) trigger.focus();
  document.dispatchEvent(new CustomEvent('command-palette-closed'));
}

function handleKeydown(event: KeyboardEvent): void {
  if (!isCommandPaletteOpen()) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeCommandPalette();
    return;
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    selectIndex(activeIndex + 1);
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    selectIndex(activeIndex - 1);
    return;
  }
  if (event.key === 'Enter') {
    const option = flatOptions[activeIndex];
    if (option) {
      event.preventDefault();
      event.stopPropagation();
      runOption(option);
    }
    return;
  }
  if (event.key === 'Tab') {
    const root = paletteRoot();
    if (!root) return;
    const focusable = Array.from(
      root.querySelectorAll<HTMLElement>('input, button, [href], [tabindex]:not([tabindex="-1"])')
    ).filter((element) => !element.hasAttribute('disabled'));
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    const current = document.activeElement;
    if (event.shiftKey && (current === first || !root.contains(current))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && current === last) {
      event.preventDefault();
      first.focus();
    }
  }
}

function handleGlobalShortcut(event: KeyboardEvent): void {
  if (event.defaultPrevented) return;
  if (isCommandPaletteOpen()) return;
  if (isTypingTarget(event.target)) return;
  const isCmdK =
    (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k';
  const isSlash = event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey;
  if (!isCmdK && !isSlash) return;
  if (!paletteRoot()) return;
  event.preventDefault();
  event.stopPropagation();
  openCommandPalette();
}

/**
 * Wire the palette once per document: global Cmd/Ctrl+K and `/` shortcuts,
 * trigger button, input filtering and keyboard navigation.
 */
export function initCommandPalette(): void {
  const root = paletteRoot();
  if (!root) return;
  const input = paletteInput();
  if (!input) return;
  if (!input.dataset.paletteWired) {
    input.dataset.paletteWired = 'true';
    input.addEventListener('input', () => {
      currentQuery = input.value;
      activeIndex = 0;
      renderPalette();
    });
    input.addEventListener('keydown', handleKeydown);
  }
  if (!root.dataset.paletteWired) {
    root.dataset.paletteWired = 'true';
    root.addEventListener('mousedown', (event) => {
      if (event.target === root) closeCommandPalette();
    });
  }
  document
    .querySelectorAll<HTMLElement>('[data-command-palette-trigger], #command-palette-trigger')
    .forEach((trigger) => {
      if (trigger.dataset.paletteTriggerWired) return;
      trigger.dataset.paletteTriggerWired = 'true';
      trigger.addEventListener('click', () => openCommandPalette());
    });
  if (!wiredDocuments.has(document)) {
    wiredDocuments.add(document);
    document.addEventListener('keydown', handleGlobalShortcut, true);
    document.addEventListener('command-palette-opened', () => {
      // Translations may arrive after first paint; keep the dialog label fresh.
      const label = tUnsafe('commandPalette.title');
      if (label) root.setAttribute('aria-label', label);
    });
  }
}

/** Re-render an open palette after a language switch. */
export function refreshCommandPaletteTranslations(): void {
  if (isCommandPaletteOpen()) renderPalette();
}
