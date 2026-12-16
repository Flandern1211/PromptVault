/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * The favourite star, shared by list rows and the reading pane.
 *
 * The star shows the stored flag (`data-favorite` and `aria-pressed`); a
 * click asks the app to store the opposite of what the star shows, and the
 * answer is what every star of the item then shows. Both places build and
 * update the star here, so neither can disagree with the other or with the
 * server.
 */

import { t } from '@/utils/i18n';
import { icon, STAR_PATH } from './list-row';
import type { PromptId } from './types';

/** Items put into the cache by id: a number or its string form mean one item. */
export function promptIdKey(id: string | number): string {
  return String(Number(id));
}

const FAVORITE_CONTROL_CLASS =
  'favorite-btn flex h-8 w-8 items-center justify-center rounded-control text-warning hover:bg-hover focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/** The stored flag the star shows. */
function isFavoriteShown(control: HTMLElement): boolean {
  return control.dataset.favorite === 'true' || control.getAttribute('aria-pressed') === 'true';
}

/** The star's name: a row's names its prompt, the pane's is generic. */
type FavoriteLabel = (favorite: boolean) => string;

const PANE_LABEL: FavoriteLabel = (favorite) =>
  t(favorite ? 'actions.removeFavorite' : 'actions.addFavorite');

/** Each star keeps the label grammar of the surface that created it. */
const favoriteLabels = new WeakMap<HTMLElement, FavoriteLabel>();
/** Latest click sequence for an item; stale responses must not repaint it. */
const favoriteClickTokens = new Map<string, number>();

function currentClickToken(id: PromptId): number {
  return favoriteClickTokens.get(promptIdKey(id)) ?? 0;
}

/** Reflect the stored favourite flag on every star of one item. */
export function setFavoriteEverywhere(
  id: PromptId,
  favorite: boolean,
  describe: FavoriteLabel = PANE_LABEL
): void {
  for (const control of document.querySelectorAll<HTMLElement>(
    `.favorite-btn[data-id="${promptIdKey(id)}"]`
  )) {
    const label = (favoriteLabels.get(control) ?? describe)(favorite);
    control.dataset.favorite = String(favorite);
    control.setAttribute('aria-pressed', String(favorite));
    control.setAttribute('aria-label', label);
    control.title = label;
    control.querySelector('svg')?.classList.toggle('fill-warning', favorite);
  }
}

/**
 * Build a star for an item. `toggle` stores the value the click asks for and
 * resolves with what the server kept, or null when the request failed.
 */
export function createFavoriteControl(
  id: PromptId,
  favorite: boolean,
  toggle: (next: boolean) => Promise<boolean | null>,
  describe: FavoriteLabel = PANE_LABEL
): HTMLButtonElement {
  const control = document.createElement('button');
  control.type = 'button';
  control.className = FAVORITE_CONTROL_CLASS;
  control.dataset.id = promptIdKey(id);
  control.append(icon(STAR_PATH, 'h-5 w-5'));
  control.dataset.favorite = String(favorite);
  control.setAttribute('aria-pressed', String(favorite));
  favoriteLabels.set(control, describe);
  // This star exists now, so the label goes on it directly; the document-wide
  // update is for the stars that were already on screen.
  control.setAttribute('aria-label', describe(favorite));
  setFavoriteEverywhere(id, favorite);
  control.addEventListener('click', () => {
    const wanted = !isFavoriteShown(control);
    const clickToken = currentClickToken(id) + 1;
    favoriteClickTokens.set(promptIdKey(id), clickToken);
    // The star follows the click at once; the answer puts back the stored
    // flag when the request was refused.
    const paint = (favoriteNow: boolean): void => {
      control.dataset.favorite = String(favoriteNow);
      control.setAttribute('aria-pressed', String(favoriteNow));
      control.setAttribute('aria-label', describe(favoriteNow));
      control.title = describe(favoriteNow);
      control.querySelector('svg')?.classList.toggle('fill-warning', favoriteNow);
    };
    paint(wanted);
    setFavoriteEverywhere(id, wanted);
    void toggle(wanted).then((stored) => {
      if (currentClickToken(id) !== clickToken) return;
      // The answer is the stored flag; a refusal shows the old one back.
      const shown = stored ?? !wanted;
      paint(shown);
      setFavoriteEverywhere(id, shown);
    });
  });
  return control;
}
