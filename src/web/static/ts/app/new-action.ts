/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * "New" from every page (spec 012, research R14).
 *
 * The shell links to `/?new=skill` for skill imports from other pages. The
 * library also accepts the legacy `/?new=prompt` address. On load it reads the
 * `new` query parameter, runs the same handler as the
 * matching New menu button, then removes the parameter with
 * `history.replaceState` so a reload or Back does not trigger it again.
 */

/** Values of the `new` query parameter that start an action. */
export type NewAction = 'prompt' | 'skill';

/** Name of the query parameter that requests a New action. */
export const NEW_ACTION_PARAM = 'new';

/** Handlers for the two New actions (the same ones the New menu buttons use). */
export interface NewActionHandlers {
  prompt: () => void;
  skill: () => void;
}

function isNewAction(value: string | null): value is NewAction {
  return value === 'prompt' || value === 'skill';
}

/**
 * Read and consume the `new` query parameter.
 *
 * The parameter is always removed when present (including for unknown values) so
 * the URL stays clean; other parameters and the hash are kept. The matching
 * handler runs only for `prompt` or `skill`.
 *
 * @param handlers - Handlers for `prompt` and `skill`.
 * @returns The action that ran, or `null` when none did.
 */
export function consumeNewActionParam(handlers: NewActionHandlers): NewAction | null {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(NEW_ACTION_PARAM)) {
    return null;
  }

  const value = url.searchParams.get(NEW_ACTION_PARAM);
  url.searchParams.delete(NEW_ACTION_PARAM);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);

  if (!isNewAction(value)) {
    return null;
  }
  handlers[value]();
  return value;
}
