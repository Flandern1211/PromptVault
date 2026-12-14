/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

interface DialogEntry {
  id: number;
  dismiss: () => void;
  closing: boolean;
}

const entries: DialogEntry[] = [];
let nextId = 0;

/** Give a library dialog a same-address entry that Back can dismiss. */
export function openDialogHistory(onBack: () => void): (onClose: () => void) => void {
  const entry: DialogEntry = { id: ++nextId, dismiss: onBack, closing: false };
  history.pushState({ libraryDialog: entry.id }, '');
  entries.push(entry);

  return (onClose) => {
    if (history.state?.libraryDialog !== entry.id) {
      onClose();
    } else if (!entry.closing) {
      // Finish the action after the underlying entry is current again. An
      // action like moving to Trash can change the selection and its address.
      entry.dismiss = onClose;
      entry.closing = true;
      history.back();
    }
  };
}

/** Consume dialog history before the library interprets the URL as a selection. */
export function handleDialogPopState(): boolean {
  const entry = entries.at(-1);
  if (!entry || history.state?.libraryDialog === entry.id) return false;
  entries.pop();
  entry.dismiss();
  return true;
}
