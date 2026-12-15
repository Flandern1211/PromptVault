/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  closeEditorPanel,
  hasDialogOverEditor,
  holdEditorBackground,
  isEditorPanelOpen,
  openEditorPanel,
  trapEditorPanelFocus,
} from '../editor-panel';

function mount(): void {
  document.body.innerHTML = `
    <header role="banner"><button id="header-btn">logo</button></header>
    <aside role="complementary"><a id="sidebar-link" href="/favorites">Favorites</a></aside>
    <div id="library-filters-panel"><button id="filter-btn">Filters</button></div>
    <div id="library-layout">
      <ul id="prompts-list"><li><a id="row-link" class="row-link" href="/prompts/1">Row</a></li></ul>
    </div>
    <section id="reading-pane"><button id="pane-btn">Copy</button></section>
    <footer role="contentinfo"><a id="footer-link" href="/docs">Docs</a></footer>
    <div id="mobile-sidebar" inert></div>
    <main id="main-content" tabindex="-1"></main>
    <div id="prompt-editor" class="hidden" role="dialog" aria-modal="true" aria-labelledby="prompt-editor-heading" tabindex="-1">
      <h2 id="prompt-editor-heading">Prompt</h2>
      <button id="cancel-btn-edit-modal">Back</button>
      <input id="prompt-title" />
      <input id="prompt-tags" type="hidden" name="tags" />
      <textarea id="prompt-content"></textarea>
      <button id="save-prompt-btn">Save</button>
    </div>
  `;
}

function click(elementId: string, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  document.getElementById(elementId)?.dispatchEvent(event);
  return event;
}

function focus(id: string): void {
  document.getElementById(id)?.focus();
}

// What pauses while the editor is open; the list and the pane do not.
const backgrounds = (): HTMLElement[] =>
  [
    'header[role="banner"]',
    'aside[role="complementary"]',
    '#library-filters-panel',
    'footer[role="contentinfo"]',
    '#mobile-sidebar',
  ]
    .map((selector) => document.querySelector<HTMLElement>(selector)!)
    .filter(Boolean);

const panel = (): HTMLElement => document.getElementById('prompt-editor')!;

describe('editor panel', () => {
  let frames: FrameRequestCallback[];

  beforeEach(() => {
    mount();
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const runFrames = (): void => {
    for (const callback of frames.splice(0)) callback(performance.now());
  };

  it('reports whether the editor dialog is open', () => {
    expect(isEditorPanelOpen()).toBe(false);
    panel().classList.remove('hidden');
    expect(isEditorPanelOpen()).toBe(true);
    panel().classList.add('hidden');
    expect(isEditorPanelOpen()).toBe(false);
  });

  describe('inert background', () => {
    // jsdom has no media queries: `matches` is false unless a test says otherwise.
    let wide = true;
    beforeEach(() => {
      wide = true;
      vi.stubGlobal(
        'matchMedia',
        vi.fn(() => ({ matches: wide }))
      );
    });

    it('makes the page around the editor inert but leaves the list live', () => {
      openEditorPanel(panel());
      for (const element of backgrounds()) {
        expect(element.inert, element.id || element.tagName).toBe(true);
      }
      // The row the editor was opened from keeps its actions: the list and
      // the reading pane beside the editor stay operable.
      expect(document.getElementById('library-layout')?.hasAttribute('inert')).toBe(false);
      expect(document.getElementById('reading-pane')?.hasAttribute('inert')).toBe(false);
      expect(panel().hasAttribute('inert')).toBe(false);
    });

    it('keeps the list operable on a phone too, beside the full-screen pane', () => {
      wide = false;
      openEditorPanel(panel());
      expect(document.getElementById('reading-pane')?.hasAttribute('inert')).toBe(false);
      expect(document.getElementById('library-layout')?.hasAttribute('inert')).toBe(false);
    });

    it('keeps a background region that was already inert', () => {
      const drawer = document.getElementById('mobile-sidebar')!;
      expect(drawer.hasAttribute('inert')).toBe(true);
      openEditorPanel(panel());
      closeEditorPanel();
      expect(drawer.hasAttribute('inert')).toBe(true);
    });

    it('restores the background when the panel closes', () => {
      openEditorPanel(panel());
      closeEditorPanel();
      for (const element of backgrounds()) {
        if (element.id === 'mobile-sidebar') continue; // it started inert
        expect(element.hasAttribute('inert'), element.id || element.tagName).toBe(false);
      }
    });

    it('keeps only what the dialog itself covers inert once the editor closes', () => {
      openEditorPanel(panel());
      const leaveDialog = holdEditorBackground()!;
      expect(hasDialogOverEditor()).toBe(true);
      closeEditorPanel();
      // The editor is gone; a dialog over it cannot outlive it, so the
      // editor's own background comes back…
      expect(document.querySelector('aside[role="complementary"]')?.hasAttribute('inert')).toBe(
        false
      );
      leaveDialog();
      expect(hasDialogOverEditor()).toBe(false);
      // …and the drawer that was inert before any of this stays that way.
      expect(document.getElementById('mobile-sidebar')?.hasAttribute('inert')).toBe(true);
    });

    it('leaves focus to the dialog when the editor closes under it', () => {
      focus('row-link');
      openEditorPanel(panel());
      const leaveDialog = holdEditorBackground()!;
      document.getElementById('row-link')!.remove();
      closeEditorPanel();
      expect(document.activeElement).not.toBe(document.getElementById('row-link'));
      leaveDialog();
    });

    it('restores the background once, however many dialogs stacked on it', () => {
      const sidebar = () => document.querySelector('aside[role="complementary"]')!;
      openEditorPanel(panel());
      const first = holdEditorBackground()!;
      const second = holdEditorBackground()!;
      first();
      expect(sidebar().hasAttribute('inert')).toBe(true);
      second();
      closeEditorPanel();
      expect(sidebar().hasAttribute('inert')).toBe(false);
      // The dialog went with the editor it borrowed, so nothing it covered
      // stays inert either.
      expect(document.getElementById('reading-pane')?.hasAttribute('inert')).toBe(false);
    });
  });

  describe('focus', () => {
    it('moves focus to the title once the panel is visible', () => {
      openEditorPanel(panel());
      expect(document.activeElement).not.toBe(document.getElementById('prompt-title'));
      runFrames();
      expect(document.activeElement).toBe(document.getElementById('prompt-title'));
    });

    it('returns focus to the control that opened the panel', () => {
      focus('row-link');
      openEditorPanel(panel());
      runFrames();
      closeEditorPanel();
      expect(document.activeElement).toBe(document.getElementById('row-link'));
    });

    it('returns to the target a flow names when the opener cannot take focus back', () => {
      // A row swipe opens the editor while focus sits in the list: the pane's
      // controls are not where the user came from, so the caller says where
      // the way back should lead.
      focus('row-link');
      document
        .getElementById('reading-pane')!
        .insertAdjacentHTML('beforeend', '<button data-pane-focus="menu">Menu</button>');
      openEditorPanel(panel(), {
        returnFocusTo: () =>
          document.querySelector<HTMLElement>('#reading-pane [data-pane-focus="menu"]'),
      });
      closeEditorPanel();
      expect(document.activeElement).toBe(
        document.querySelector('#reading-pane [data-pane-focus="menu"]')
      );
    });

    it('falls back to the first row when the opener is gone', () => {
      const opener = document.getElementById('row-link')!;
      const nextRow = document.createElement('a');
      nextRow.className = 'row-link';
      nextRow.href = '/prompts/2';
      nextRow.textContent = 'Next row';
      opener.after(nextRow);

      opener.focus();
      openEditorPanel(panel());
      runFrames();
      opener.remove();
      closeEditorPanel();
      expect(document.activeElement).toBe(nextRow);
    });

    it('falls back when the opener became hidden', () => {
      const opener = document.getElementById('row-link')!;
      const nextRow = document.createElement('a');
      nextRow.className = 'row-link';
      nextRow.href = '/prompts/2';
      opener.after(nextRow);
      opener.focus();
      openEditorPanel(panel());
      runFrames();
      opener.hidden = true;
      closeEditorPanel();
      expect(document.activeElement).toBe(nextRow);
    });

    it('falls back when the opener became disabled', () => {
      const opener = document.getElementById('row-link') as HTMLAnchorElement;
      opener.focus();
      openEditorPanel(panel());
      runFrames();
      opener.setAttribute('aria-disabled', 'true');
      closeEditorPanel();
      expect(document.activeElement).toBe(document.getElementById('main-content'));
    });

    it('focuses the main content, made focusable, when no row can take focus', () => {
      const main = document.getElementById('main-content')!;
      main.removeAttribute('tabindex');
      document.getElementById('library-layout')!.remove();
      openEditorPanel(panel());
      closeEditorPanel();
      expect(main.getAttribute('tabindex')).toBe('-1');
      expect(document.activeElement).toBe(main);
    });

    it('leaves the main region outside any inert background before focusing it', () => {
      // The real page nests main inside #library-layout, which stays live.
      const layout = document.getElementById('library-layout')!;
      const main = document.getElementById('main-content')!;
      layout.appendChild(main);
      document.getElementById('row-link')!.remove();
      main.removeAttribute('tabindex');

      openEditorPanel(panel());
      expect(layout.hasAttribute('inert')).toBe(false);
      closeEditorPanel();

      expect(main.closest('[inert]')).toBeNull();
      expect(document.activeElement).toBe(main);
    });
  });

  describe('focus trap', () => {
    it('wraps Tab from the last control to the first', () => {
      openEditorPanel(panel());
      focus('save-prompt-btn');
      const event = click('save-prompt-btn');
      trapEditorPanelFocus(event, panel());
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(document.getElementById('cancel-btn-edit-modal'));
    });

    it('wraps Shift+Tab from the first control to the last', () => {
      openEditorPanel(panel());
      focus('cancel-btn-edit-modal');
      const event = click('cancel-btn-edit-modal', true);
      trapEditorPanelFocus(event, panel());
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(document.getElementById('save-prompt-btn'));
    });

    it('pulls focus back inside when it sits on the background', () => {
      openEditorPanel(panel());
      focus('header-btn');
      const event = click('header-btn');
      trapEditorPanelFocus(event, panel());
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(document.getElementById('cancel-btn-edit-modal'));
    });

    it('leaves Tab alone between controls of the panel', () => {
      openEditorPanel(panel());
      focus('prompt-title');
      const event = click('prompt-title');
      trapEditorPanelFocus(event, panel());
      expect(event.defaultPrevented).toBe(false);
    });

    it('ignores keys other than Tab', () => {
      openEditorPanel(panel());
      focus('save-prompt-btn');
      const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      trapEditorPanelFocus(event, panel());
      expect(event.defaultPrevented).toBe(false);
    });

    it('skips a disabled first control and a tabindex=-1 trailing control at the edges', () => {
      const back = document.getElementById('cancel-btn-edit-modal') as HTMLButtonElement;
      const save = document.getElementById('save-prompt-btn') as HTMLButtonElement;
      const hiddenFromTab = document.createElement('button');
      hiddenFromTab.id = 'history-emulation-btn';
      hiddenFromTab.tabIndex = -1;
      hiddenFromTab.textContent = 'Parked';
      save.after(hiddenFromTab);
      back.disabled = true;

      // Shift+Tab on a middle control steps back to the first focusable one,
      // never the disabled Back button.
      openEditorPanel(panel());
      const title = document.getElementById('prompt-title');
      title?.focus();
      const event = click('prompt-title', true);
      trapEditorPanelFocus(event, panel());
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(save);

      // Forward Tab from the last focusable control wraps to the first focusable
      // one (the tabindex=-1 control after Save is not in the trap).
      const forward = click('save-prompt-btn');
      trapEditorPanelFocus(forward, panel());
      expect(forward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(title);
    });

    it('does not make a hidden input the first stop', async () => {
      // The tag list submits through a hidden field; Tab never lands on it.
      // Checked against the shared focus helper rather than the trap: the
      // trap is only wired up for the real editor in the page.
      const { getFocusableElements } = await import('@/utils/focus-management');
      panel().querySelector('#prompt-tags')?.setAttribute('tabindex', '0');
      const focusable = getFocusableElements(panel()).map((element) => element.id);
      expect(focusable).not.toContain('prompt-tags');
      expect(focusable[0]).toBe('cancel-btn-edit-modal');
      expect(focusable.at(-1)).toBe('save-prompt-btn');
    });

    it('never traps on a natively disabled or aria-disabled control', () => {
      const save = document.getElementById('save-prompt-btn') as HTMLButtonElement;
      save.setAttribute('aria-disabled', 'true');
      openEditorPanel(panel());
      const back = document.getElementById('cancel-btn-edit-modal');
      back?.focus();
      const event = click('cancel-btn-edit-modal', true);
      trapEditorPanelFocus(event, panel());
      // The last focusable control is the content textarea, not the disabled Save.
      expect(document.activeElement).toBe(document.getElementById('prompt-content'));
    });

    it('skips a disabled first control and a tabindex=-1 trailing control at the edges', () => {
      const back = document.getElementById('cancel-btn-edit-modal') as HTMLButtonElement;
      const save = document.getElementById('save-prompt-btn') as HTMLButtonElement;
      const parked = document.createElement('button');
      parked.id = 'history-emulation-btn';
      parked.tabIndex = -1;
      parked.textContent = 'Parked';
      save.after(parked);
      back.disabled = true;

      // Shift+Tab on a middle control steps back to the first focusable one,
      // never the disabled Back button.
      openEditorPanel(panel());
      const first = document.getElementById('prompt-title');
      first?.focus();
      const event = click('prompt-title', true);
      trapEditorPanelFocus(event, panel());
      expect(event.defaultPrevented).toBe(true);
      // The disabled Back button is not the wrap target any more.
      expect(document.activeElement).toBe(save);

      // Forward Tab from the last focusable control wraps to the first focusable
      // one (the tabindex=-1 control after Save is not in the trap).
      const forward = click('save-prompt-btn');
      trapEditorPanelFocus(forward, panel());
      expect(forward.defaultPrevented).toBe(true);
      // Save is the last focusable control; the parked one after it is skipped.
      expect(document.activeElement).toBe(first);
    });

    it('never traps on a natively disabled or aria-disabled control', () => {
      const save = document.getElementById('save-prompt-btn') as HTMLButtonElement;
      save.setAttribute('aria-disabled', 'true');
      openEditorPanel(panel());
      document.getElementById('cancel-btn-edit-modal')?.focus();
      const event = click('cancel-btn-edit-modal', true);
      trapEditorPanelFocus(event, panel());
      // The last focusable control is the content textarea, not the disabled Save.
      expect(document.activeElement).toBe(document.getElementById('prompt-content'));
    });

    it('parks focus on the panel when it has no visible control', () => {
      openEditorPanel(panel());
      panel()
        .querySelectorAll('button, input, textarea, a[href]')
        .forEach((element) => {
          element.setAttribute('hidden', '');
        });
      const event = click('save-prompt-btn');
      trapEditorPanelFocus(event, panel());
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(panel());
    });
  });
});
