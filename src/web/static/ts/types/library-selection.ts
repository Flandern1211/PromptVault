/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Selection state of the library's list and reading pane
 * (specs/014-library-reading-pane/data-model.md).
 */

import type { LibraryView } from '@/app/library-view';

/** An item address: the view it was opened from and the raw last path segment. */
export interface PromptAddress {
  view: LibraryView;
  /** Raw segment; only `^[1-9][0-9]{0,17}$` is ever requested from the API. */
  ref: string;
}

/** `prompt` is any open library item, prompt or skill (#155). */
export type SelectionKind = 'prompt' | null;

export interface SelectionState {
  view: LibraryView;
  /** `null` means nothing is selected. */
  ref: string | null;
  kind: SelectionKind;
}

/** What caused a selection change; the pane uses it to decide focus and timing. */
export type SelectionTrigger =
  'initial' | 'pointer' | 'enter' | 'keyboard' | 'history' | 'clear' | 'back';

export interface SelectionChange {
  state: SelectionState;
  previous: SelectionState;
  trigger: SelectionTrigger;
}

/** What the reading pane shows. */
export type PaneState =
  | 'empty-library'
  | 'nothing-selected'
  | 'loading'
  | 'ready'
  | 'skill'
  | 'not-found'
  | 'offline-not-found'
  | 'load-error';

/** `history.state` of an entry created by the selection controller. */
export interface SelectionHistoryState {
  pv: 'selection';
  ref: string | null;
  /** The entry below this one is this page's list, so Back can pop to it. */
  fromList?: boolean;
}
