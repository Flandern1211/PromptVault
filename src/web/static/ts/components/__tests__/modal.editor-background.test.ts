/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => key), language: 'en' } }));

import { createModal } from '../modal';
import { closeEditorPanel, openEditorPanel } from '../../app/editor-panel';

function mountLibrary(): void {
  document.body.innerHTML = `
    <main id="main-content" tabindex="-1">
      <div id="library-layout"><ul id="prompts-list"></ul></div>
    </main>
    <div id="prompt-editor" class="hidden" role="dialog"></div>`;
}

const editor = (): HTMLElement => document.getElementById('prompt-editor')!;
const layout = (): HTMLElement => document.getElementById('library-layout')!;

beforeEach(() => {
  mountLibrary();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(performance.now());
    return 1;
  });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true }))
  );
  editor().classList.remove('hidden');
  openEditorPanel(editor());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a dialog opened over the editor', () => {
  it('keeps the page inert after the editor closes, until it closes itself', () => {
    const modal = createModal({ title: 'Share', content: 'x', overEditor: true });
    document.body.appendChild(modal.element);
    modal.open();
    expect(layout().hasAttribute('inert')).toBe(true);

    // The editor goes away while the dialog is up: the page stays out of reach.
    editor().classList.add('hidden');
    closeEditorPanel();
    expect(layout().hasAttribute('inert')).toBe(true);

    modal.close();
    expect(layout().hasAttribute('inert')).toBe(false);
    expect(document.body.hasAttribute('inert')).toBe(false);
  });

  it('restores the page only after the last of stacked dialogs closes', () => {
    const first = createModal({ title: 'Share', content: 'x', overEditor: true });
    const second = createModal({ title: 'History', content: 'y', overEditor: true });
    document.body.append(first.element, second.element);
    first.open();
    second.open();

    first.close();
    expect(layout().hasAttribute('inert')).toBe(true);
    second.close();
    // Both dialogs are gone; the editor underneath is not, so the page stays
    // inert until it closes too.
    expect(layout().hasAttribute('inert')).toBe(true);
    editor().classList.add('hidden');
    closeEditorPanel();
    expect(layout().hasAttribute('inert')).toBe(false);
  });

  it('opens normally outside the editor', () => {
    editor().classList.add('hidden');
    closeEditorPanel();
    const modal = createModal({ title: 'Share', content: 'x' });
    document.body.appendChild(modal.element);
    modal.open();
    modal.close();
    expect(layout().hasAttribute('inert')).toBe(false);
    expect(document.body.hasAttribute('inert')).toBe(false);
  });
});
