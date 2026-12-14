/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleDialogPopState, openDialogHistory } from '../dialog-history';

afterEach(() => {
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('library dialog history', () => {
  it('dismisses only the top dialog on each Back', () => {
    const closeDetail = vi.fn();
    const closeConfirmation = vi.fn();
    const selection = { pv: 'selection', ref: '1' };
    history.replaceState(selection, '', '/prompts/1');
    openDialogHistory(closeDetail);
    const detailEntry = history.state;
    openDialogHistory(closeConfirmation);

    history.replaceState(detailEntry, '');
    expect(handleDialogPopState()).toBe(true);
    expect(closeConfirmation).toHaveBeenCalledOnce();
    expect(closeDetail).not.toHaveBeenCalled();

    history.replaceState(selection, '');
    expect(handleDialogPopState()).toBe(true);
    expect(closeDetail).toHaveBeenCalledOnce();
    expect(handleDialogPopState()).toBe(false);
  });

  it('runs a dialog action after returning to the selection entry', () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const onBack = vi.fn();
    const onAction = vi.fn();
    const close = openDialogHistory(onBack);

    close(onAction);
    close(onAction);
    expect(back).toHaveBeenCalledOnce();
    expect(onAction).not.toHaveBeenCalled();

    history.replaceState(null, '');
    expect(handleDialogPopState()).toBe(true);
    expect(onAction).toHaveBeenCalledOnce();
    expect(onBack).not.toHaveBeenCalled();
  });
});
