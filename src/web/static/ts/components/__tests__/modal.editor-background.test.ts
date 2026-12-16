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
  // The page leaves the reading pane live while the editor is open, so it is
  // the region a dialog over the editor must keep inert for itself.
  document.body.innerHTML = `
    <main id="main-content" tabindex="-1">
      <div id="library-layout"><ul id="prompts-list"></ul></div>
    </main>
    <header role="banner"></header>
    <section id="reading-pane"></section>
    <div id="prompt-editor" class="hidden" role="dialog"></div>`;
}

const editor = (): HTMLElement => document.getElementById('prompt-editor')!;
const pane = (): HTMLElement => document.getElementById('reading-pane')!;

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
  beforeEach(() => {
    // Each test starts with the editor open, as the page would have it.
    editor().classList.remove('hidden');
    openEditorPanel(editor());
  });

  it('keeps the pane inert while the dialog is up, and frees it when the editor closes', () => {
    const modal = createModal({ title: 'Share', content: 'x', overEditor: true });
    document.body.appendChild(modal.element);
    modal.open();
    // The dialog is modal over the whole page, the pane beside the editor too.
    expect(pane().hasAttribute('inert')).toBe(true);

    // A dialog cannot outlive the panel that opened it: closing the editor
    // brings the page (the pane included) back at once.
    editor().classList.add('hidden');
    closeEditorPanel();
    expect(pane().hasAttribute('inert')).toBe(false);

    modal.close();
    expect(pane().hasAttribute('inert')).toBe(false);
    expect(document.getElementById('main-content')?.hasAttribute('inert')).toBe(false);
    expect(document.body.hasAttribute('inert')).toBe(false);
  });

  it('lifts the shared hold only when the last stacked dialog closes', () => {
    const first = createModal({ title: 'Share', content: 'x', overEditor: true });
    const second = createModal({ title: 'History', content: 'y', overEditor: true });
    document.body.append(first.element, second.element);
    first.open();
    second.open();
    expect(pane().hasAttribute('inert')).toBe(true);

    first.close();
    // One dialog is still up, so the pane stays inert for it.
    expect(pane().hasAttribute('inert')).toBe(true);
    second.close();
    // Both closed, the editor still open: only the editor's own rules apply.
    expect(pane().hasAttribute('inert')).toBe(false);
    expect(document.querySelector('header[role="banner"]')?.hasAttribute('inert')).toBe(true);

    editor().classList.add('hidden');
    closeEditorPanel();
    expect(document.querySelector('header[role="banner"]')?.hasAttribute('inert')).toBe(false);
  });

  it('opens normally outside the editor', () => {
    editor().classList.add('hidden');
    closeEditorPanel();
    const modal = createModal({ title: 'Share', content: 'x', overEditor: true });
    document.body.appendChild(modal.element);
    modal.open();
    // With no editor hold to borrow, the modal makes the page inert itself.
    expect(document.querySelector('header[role="banner"]')?.hasAttribute('inert')).toBe(true);
    expect(document.getElementById('main-content')?.hasAttribute('inert')).toBe(true);
    modal.close();
    expect(pane().hasAttribute('inert')).toBe(false);
    expect(document.body.hasAttribute('inert')).toBe(false);
    expect(document.querySelector('header[role="banner"]')?.hasAttribute('inert')).toBe(false);
    expect(document.getElementById('main-content')?.hasAttribute('inert')).toBe(false);
  });
});
