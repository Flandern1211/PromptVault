/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * The library selection and its address (014-library-reading-pane).
 *
 * This module is the only one that calls `pushState` or `replaceState` for
 * selections. Click, tap and Enter push an entry; Up, Down and delete replace
 * the current one (contracts/ui-behaviour.md, "History"). On `popstate` the
 * address is the source of truth for the reading pane and editor.
 */

import type {
  PromptAddress,
  PromptViewName,
  SelectionChange,
  SelectionHistoryState,
  SelectionState,
  SelectionTrigger,
} from '@/types/library-selection';
import { handleDialogPopState } from '@/utils/dialog-history';
import { announce } from '@/utils/a11y';
import type { LibraryView } from './library-view';

const REF_PATTERN = /^[1-9][0-9]{0,17}$/;
const ADDRESS_PATTERN = /^\/(?:(favorites|shared)\/)?prompts\/([^/]*)$/;
const ANNOUNCER_ID = 'keyboard-navigation-announcer';

type SelectionListener = (change: SelectionChange) => void;

let selection: SelectionState = { view: 'library', ref: null, kind: null };
const listeners = new Set<SelectionListener>();
let backRequested = false;
let historyVersion: string | null = null;

/** Only these references are ever requested from the API. */
export function isValidRef(ref: string): boolean {
  return REF_PATTERN.test(ref);
}

export function parseAddress(pathname: string): PromptAddress | null {
  const match = ADDRESS_PATTERN.exec(pathname);
  if (!match) return null;
  const view = (match[1] ?? 'library') as PromptViewName;
  return { view, ref: match[2] ?? '' };
}

/** The address of a prompt in a view, or of the view itself when `ref` is null. */
export function buildAddress(view: LibraryView, ref: string | null): string {
  const viewPath = view === 'library' ? '/' : `/${view}`;
  // Skills have no addresses, in their own view or anywhere else.
  if (ref === null || view === 'skills') return viewPath;
  const prefix = view === 'library' ? '' : viewPath;
  return `${prefix}/prompts/${encodeURIComponent(ref)}`;
}

export function getSelection(): SelectionState {
  return selection;
}

export function subscribeSelection(listener: SelectionListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Set the view of this page load and forget any earlier selection. */
export function initSelection(view: LibraryView): void {
  selection = { view, ref: null, kind: null };
  backRequested = false;
  historyVersion = null;
}

/** The title shown on the row of an item, if that row is in the list. */
export function rowTitle(ref: string): string | null {
  const row = Array.from(document.querySelectorAll<HTMLElement>('#prompts-list .prompt-item')).find(
    (item) => item.dataset.id === ref
  );
  return row?.dataset.navLabel || null;
}

/** Tell screen readers which item is selected now (FR-027). */
export function announceSelection(title: string): void {
  announce(title, { id: ANNOUNCER_ID });
}

function apply(ref: string | null, kind: SelectionState['kind'], trigger: SelectionTrigger): void {
  const previous = selection;
  historyVersion = ref === null ? null : historyVersionFromLocation();
  selection = { view: previous.view, ref, kind };
  if (ref !== null && ref !== previous.ref) {
    const title = rowTitle(ref);
    if (title) announceSelection(title);
  }
  const change: SelectionChange = { state: selection, previous, trigger };
  listeners.forEach((listener) => listener(change));
}

function entryState(): SelectionHistoryState | null {
  const state = window.history.state as SelectionHistoryState | null;
  return state?.pv === 'selection' ? state : null;
}

/** Wait before writing an address the browser refused. */
const HISTORY_RETRY_MS = 1000;
let historyRetry: ReturnType<typeof setTimeout> | null = null;

function cancelHistoryRetry(): void {
  if (historyRetry !== null) clearTimeout(historyRetry);
  historyRetry = null;
}

/**
 * Write a history entry. Safari throws when the calls come too fast (a held
 * arrow key): the selection must still follow, and the address catches up.
 */
function writeEntry(
  method: 'pushState' | 'replaceState',
  state: SelectionHistoryState,
  address: string
): void {
  cancelHistoryRetry();
  try {
    window.history[method](state, '', address);
  } catch {
    historyRetry = setTimeout(() => writeEntry(method, state, address), HISTORY_RETRY_MS);
  }
}

function replaceEntry(ref: string | null, address: string): void {
  const state: SelectionHistoryState = {
    pv: 'selection',
    ref,
    // Replacing an entry does not change what lies below it.
    fromList: entryState()?.fromList === true,
  };
  writeEntry('replaceState', state, address);
}

function pushSelection(ref: string, trigger: SelectionTrigger): void {
  const address = buildAddress(selection.view, ref);
  // Enter after Up/Down finds the address already in place: no duplicate entry.
  if (window.location.pathname !== address) {
    const state: SelectionHistoryState = {
      pv: 'selection',
      ref,
      fromList: window.location.pathname === buildAddress(selection.view, null),
    };
    writeEntry('pushState', state, address);
  }
  apply(ref, 'prompt', trigger);
}

/** Click or tap on a prompt row. */
export function selectByPointer(ref: string): void {
  pushSelection(ref, 'pointer');
}

/** Enter on a prompt row: same history rule as a click, then focus the pane. */
export function activateByEnter(ref: string): void {
  pushSelection(ref, 'enter');
}

/** Up, Down, Home or End onto a prompt row. */
export function selectByKeyboard(ref: string): void {
  replaceEntry(ref, buildAddress(selection.view, ref));
  apply(ref, 'prompt', 'keyboard');
}

/** Keyboard movement onto a skill row: a summary, with the view's own address. */
export function selectSkillByKeyboard(ref: string): void {
  replaceEntry(null, buildAddress(selection.view, null));
  apply(ref, 'skill-summary', 'keyboard');
}

/** Deselect, for example after the open prompt moved to Trash. */
export function clearSelection(trigger: 'clear' | 'back' = 'clear'): void {
  replaceEntry(null, buildAddress(selection.view, null));
  apply(null, null, trigger);
}

/**
 * The Back control of the full-screen pane: pop to the list when it is the
 * entry below, else replace the current entry with the view's address.
 */
export function goBack(): void {
  if (historyVersion === null && entryState()?.fromList) {
    backRequested = true;
    window.history.back();
    return;
  }
  clearSelection('back');
}

/** Null means Prompt, an empty string means History with its default selection. */
export function getHistoryVersion(): string | null {
  return historyVersion;
}

function historyVersionFromLocation(): string | null {
  const params = new URLSearchParams(location.search);
  return params.get('tab') === 'history' ? (params.get('version') ?? '') : null;
}

export function setHistoryAddress(version: string | null, replace = false): void {
  const { view, ref } = selection;
  if (ref === null || selection.kind !== 'prompt' || version === historyVersion) return;
  const address = buildAddress(view, ref);
  const params = new URLSearchParams();
  if (version !== null) params.set('tab', 'history');
  if (version) params.set('version', version);
  const suffix = params.size ? `?${params}` : '';
  const state: SelectionHistoryState = {
    pv: 'selection',
    ref,
    fromList: replace && entryState()?.fromList === true,
  };
  historyVersion = version;
  writeEntry(replace ? 'replaceState' : 'pushState', state, address + suffix);
}

/** Apply the current address after Back or Forward. */
export function syncSelectionFromLocation(): void {
  cancelHistoryRetry();
  const ref = parseAddress(window.location.pathname)?.ref ?? null;
  const trigger: SelectionTrigger = backRequested ? 'back' : 'history';
  backRequested = false;
  if (
    ref === selection.ref &&
    selection.kind !== 'skill-summary' &&
    historyVersion === historyVersionFromLocation()
  )
    return;
  apply(ref, ref === null ? null : 'prompt', trigger);
}

const EDITOR_PATTERN = /^\/(?:(favorites|shared)\/)?prompts\/(new|([^/]+)\/edit)$/;

export function readEditorAddress(): { ref: string | null } | null {
  const match = EDITOR_PATTERN.exec(window.location.pathname);
  return match ? { ref: match[3] ?? null } : null;
}

export function buildEditorAddress(ref: string | null): string {
  const view = getSelection().view;
  if (ref !== null) return `${buildAddress(view, ref)}/edit`;
  const prefix = view === 'library' || view === 'skills' ? '' : `/${view}`;
  return `${prefix}/prompts/new`;
}

let editorOrigin: string | null = null;

export function pushEditorAddress(ref: string | null): void {
  cancelHistoryRetry();
  editorOrigin = window.location.pathname;
  const returnRef = selection.kind === 'prompt' ? selection.ref : null;
  history.pushState({ editorReturnRef: returnRef }, '', buildEditorAddress(ref));
}

export function leaveEditorAddress(ref: string | null): void {
  const returnAddress = buildAddress(selection.view, ref);
  const canPop = editorOrigin === returnAddress && selection.kind !== 'skill-summary';
  editorOrigin = null;
  if (canPop) history.back();
  else replacePromptAddress(ref);
}

export function replacePromptAddress(ref: string | null): void {
  replaceEntry(ref, buildAddress(selection.view, ref));
  if (ref !== null || selection.kind !== 'skill-summary') syncSelectionFromLocation();
}

export interface PopStateOverlays {
  handleEditorPopState: () => void;
  openAddressedEditor: () => boolean;
}

function isShown(id: string): boolean {
  const element = document.getElementById(id);
  return element !== null && !element.classList.contains('hidden');
}

/** Browser Back dismisses the topmost overlay before changing selection. */
export function handlePopState(overlays: PopStateOverlays): void {
  cancelHistoryRetry();
  if (handleDialogPopState()) return;
  if (isShown('prompt-editor')) {
    overlays.handleEditorPopState();
  } else if (!overlays.openAddressedEditor()) {
    syncSelectionFromLocation();
  }
}

/**
 * Select what the page was opened with. The server echoes the reference in
 * `data-selected-ref`; a page served from the offline cache has none, so the
 * address is read as well.
 */
export function readInitialSelection(): void {
  const address = parseAddress(window.location.pathname);
  if (!address) {
    apply(null, null, 'initial');
    return;
  }
  const echoed = document.getElementById('main-content')?.dataset.selectedRef;
  apply(echoed || address.ref, 'prompt', 'initial');
}
