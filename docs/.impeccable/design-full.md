---
name: PromptVault
description: A calm, flat, self-hosted library for prompts and skills.
colors:
  action-blue: '#1d4ed8'
  action-blue-deep: '#1e40af'
  link-navy: '#1e3a8a'
  tint-blue: '#eff6ff'
  focus-blue: '#4a90e2'
  skill-green: '#10b981'
  amber-action: '#b45309'
  amber-action-deep: '#92400e'
  danger-red: '#b91c1c'
  paper: '#ffffff'
  ink: '#111827'
  mist: '#f3f4f6'
  hairline: '#e5e7eb'
  stone: '#6b7280'
  night-page: '#111827'
  night-surface: '#1f2937'
  night-field: '#374151'
typography:
  display:
    fontFamily: 'Outfit, sans-serif'
    fontSize: '2rem'
    fontWeight: 700
    lineHeight: 1.25
  headline:
    fontFamily: 'Outfit, sans-serif'
    fontSize: '1.5rem'
    fontWeight: 600
    lineHeight: 1.3
  title:
    fontFamily: 'Outfit, sans-serif'
    fontSize: '1.125rem'
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: 'Outfit, sans-serif'
    fontSize: '1rem'
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: 'Outfit, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 500
    lineHeight: 1.5
rounded:
  md: '6px'
  lg: '8px'
  full: '999px'
spacing:
  sm: '8px'
  md: '16px'
  lg: '24px'
components:
  button-primary:
    backgroundColor: '{colors.action-blue}'
    textColor: '{colors.paper}'
    rounded: '{rounded.md}'
    padding: '8px 16px'
    typography: '{typography.label}'
  button-primary-hover:
    backgroundColor: '{colors.action-blue-deep}'
  button-secondary:
    backgroundColor: '{colors.hairline}'
    textColor: '{colors.ink}'
    rounded: '{rounded.md}'
    padding: '8px 16px'
  button-danger:
    backgroundColor: '{colors.danger-red}'
    textColor: '{colors.paper}'
    rounded: '{rounded.md}'
    padding: '8px 16px'
  input-field:
    backgroundColor: '{colors.mist}'
    textColor: '{colors.ink}'
    rounded: '{rounded.md}'
    padding: '8px 12px'
  card-bordered:
    backgroundColor: '{colors.paper}'
    textColor: '{colors.ink}'
    rounded: '{rounded.lg}'
    padding: '16px'
  shell-bar:
    backgroundColor: '{colors.paper}'
    textColor: '{colors.ink}'
    height: '64px'
  button-new:
    backgroundColor: '{colors.action-blue}'
    textColor: '{colors.paper}'
    rounded: '{rounded.md}'
    height: '40px'
    padding: '0 12px'
  nav-bar-item-hover:
    backgroundColor: '{colors.mist}'
    textColor: '{colors.ink}'
    rounded: '{rounded.md}'
    padding: '0 12px'
  nav-bar-item-current:
    textColor: '{colors.ink}'
    rounded: '{rounded.md}'
    padding: '0 12px'
  menu-panel:
    backgroundColor: '{colors.paper}'
    textColor: '{colors.ink}'
    rounded: '{rounded.lg}'
    padding: '6px'
    width: '272px'
  drawer-row-current:
    backgroundColor: '{colors.tint-blue}'
    textColor: '{colors.ink}'
    rounded: '{rounded.md}'
    height: '44px'
---

<!-- SPDX-License-Identifier: MPL-2.0 -->

# Design System: PromptVault

## Overview

**Creative North Star: "The Quiet Archive"**

PromptVault looks like a well-kept library: flat, legible, and unhurried. Content leads. Chrome recedes. One blue marks what you can act on, and everything else stays in gray and white (or their night equivalents). It is an Operate surface, used daily by people who may not be technical, so scanability and predictability beat expression.

The system is Tailwind v4 utilities over a small set of tokens: one humanist sans (Outfit), two corner radii, hairline borders, tonal fills. Surfaces are flat. Depth is reserved for things that float above the page. Dark mode follows the profile's System, Light or Dark choice (System tracks the OS) and swaps surfaces for a stack of gray-900, gray-800 and gray-700 without changing the structure.

**Key Characteristics:**

- Flat surfaces separated by hairline borders and tonal fills, not shadows.
- One action color (blue); green marks skills and success, amber marks secondary emphasis and warnings.
- One typeface in five weights; hierarchy comes from size and weight.
- Visible, high-contrast keyboard focus everywhere.
- Light and dark parity, driven by the saved System, Light or Dark preference, which `theme.js` applies as a `.dark` class before first paint.

## Colors

A restrained blue-on-neutral palette. Blue is rare and means "act here"; the rest is a cool gray ladder.

### Primary

- **Action Blue** (#1d4ed8, Tailwind blue-700): primary buttons, the New button, the 2 px current-location underline in the header bar, selected states. The accessible step, chosen over the config's brighter primary-500 (#3b82f6) for white-text contrast.
- **Deep Action Blue** (#1e40af): hover for Action Blue.
- **Link Navy** (#1e3a8a): default link and skip-link color; darkens to #1e40af on hover.
- **Tint Blue** (#eff6ff): the "colored" card background, light selected rows and the current row of the mobile drawer.
- **Focus Blue** (#4a90e2): the 3px keyboard focus outline on all interactive elements.

### Secondary

- **Skill Green** (#10b981 with #059669 and #047857 steps): success states (`secondary-*` tokens).
- **Skill Purple** (purple-100/800, purple-900/100 at night): the identity of skills, used only on the type badge.

### Tertiary

- **Amber Action** (#b45309, hover #92400e): the accent button and warning text; warning text is forced to #854d0e (light) or #fcd34d (dark) for contrast.
- **Danger Red** (#b91c1c in light, #fca5a5 in dark for text; red-500/600 fills for danger buttons): destructive actions and errors.

### Neutral

- **Paper** (#ffffff): page and card background in light mode.
- **Ink** (#111827): body text.
- **Mist** (#f3f4f6): input fills, muted surfaces, secondary hover.
- **Hairline** (#e5e7eb): borders, dividers, secondary button fill.
- **Stone** (#6b7280): secondary and helper text.
- **Night Page** (#111827), **Night Surface** (#1f2937), **Night Field** (#374151): the dark-mode page, card/modal, and input steps (the Tailwind gray-900, gray-800 and gray-700 steps under the `dark:` variant).

### Named Rules

**The One Voice Rule.** Blue means action. Do not use blue as decoration, as a section color, or for large fills outside primary buttons and active states.

**The Contrast Floor Rule.** Text and interactive boundaries meet WCAG 2.1 AA (4.5:1 text, 3:1 UI). Reach for the 700 step on light backgrounds, not the 500 step.

## Typography

**Display Font:** Outfit (with sans-serif fallback)
**Body Font:** Outfit
**Label/Mono Font:** Outfit; code and skill file contents use the browser monospace stack.

**Character:** A rounded geometric sans that stays friendly without being playful. One family keeps the interface quiet; weight and size do the work.

### Hierarchy

- **Display** (700, 32px / 2rem, 1.25): page titles.
- **Headline** (600, 24px / 1.5rem, 1.3): section headings and modal titles.
- **Title** (600, fluid 17 to 18px, 1.4): item titles in dialogs and views (`.text-prompt-title`). Library row titles are 15px semibold, one line.
- **Body** (400, 16px, 1.5): descriptions, form text, prompt content. Prompt text in the reading pane is 16px with relaxed leading, at most 68 characters wide.
- **Label** (500, 14px, 1.5): buttons, nav items, field labels, chips.

### Named Rules

**The Single Family Rule.** Outfit only. Never introduce a second typeface for emphasis.

**The 16px Input Rule.** Form controls stay at 16px so mobile browsers do not zoom on focus.

## Layout

A mobile-first responsive layout on Tailwind's default breakpoints (`sm` 640, `md` 768, `lg` 1024, `xl` 1280). The library is a list of prompts and skills beside a reading pane, like a mail client. From 1280px: filter sidebar, a 400px list column and the pane, each scrolling on its own under the header. From 1024px to 1279px: the sidebar's controls become a toolbar above a 380px list. Below 1024px the list fills the width and an open prompt takes the whole screen, with a Back bar in place of the header and Copy pinned to the bottom. The pane's content column is capped at 760px and centred. Spacing is the 4px Tailwind scale; components use 8, 12, 16 and 24px steps. Tables and list pages are dense and left-aligned; modals are centered with a capped height (`max-h-[90vh]`) and scrolling body.

## Elevation & Depth

Flat by default. Cards, inputs and panels are separated by hairline borders and tonal fills (white on mist, or gray-800 on gray-900 at night). The theme config sets `shadow` to none, and flat is the baseline. Shadows appear only on overlays that float above the page: modals (`shadow-lg`), the Settings, Account and New menus (`shadow-lg`), the mobile drawer (`shadow-xl`) and other popovers. The header bar itself is flat. A scrim (black at 50% opacity) sits behind modals. The "elevated" card variant exists but is the exception.

### Named Rules

**The Overlay-Only Shadow Rule.** A shadow means "this sits above the page." Do not put shadows on resting cards, inputs, or buttons.

## Shapes

Gently rounded, never pill-shaped except for status chips. Controls (buttons, inputs, tabs, menu items) use 6px (`rounded-md`); containers (cards, modals, panels) use 8px (`rounded-lg`); chips and avatars use full rounding (999px). Borders are 1px hairline on containers and 2px on text fields, which also carry the validation color.

## Components

Quiet and predictable: each control looks the same wherever it appears.

### Buttons

- **Shape:** gently rounded (6px).
- **Primary:** Action Blue fill, white text, 8px by 16px padding (md), medium weight.
- **Secondary:** Hairline-gray fill with Ink text; outline variant is transparent with a gray-300 border.
- **Accent / Danger:** Amber Action and Danger Red fills with white text.
- **Hover / Focus:** a darker or lighter fill on hover with stable dimensions; keyboard focus shows a 2px ring with a 2px offset (blue-700, red for danger). Disabled drops to 50% opacity with no hover effect.

### Chips

- **Style:** small, fully rounded chips. Categories keep a neutral fill and may use their assigned color on the outline. Tags may use a muted tint. Selection controls use a check or an explicit pressed state.

### Cards / Containers

- **Corner Style:** 8px.
- **Background:** Paper (light) or Night Surface (dark).
- **Shadow Strategy:** none at rest; see Elevation.
- **Border:** 1px Hairline on the bordered variant, which is the default for lists.
- **Internal Padding:** 16px.

### Inputs / Fields

- **Style:** Mist fill, 2px border in the same color, 6px radius, 8px by 12px padding, 16px text.
- **Focus:** the fill turns to white, the border to blue-500, and a 2px ring appears, with the 3px Focus Blue outline for keyboard focus.
- **Error / Disabled:** error fields use a red-50 fill and red-500 border; valid fields use green. Read-only fields use gray-50 and a default cursor. Never rely on color alone: errors also carry text.

### Library List

- **Row:** two lines, separated from the next by a hairline: bulk checkbox; title (one line, ellipsis), favorite star only when set, last update (Today, then day and month, then with the year); skill badge first, category chip, up to three tags, then "+N". No body text. In search results with a content match, the snippet is a third line.
- **Open row:** Tint Blue fill and a full 1px blue outline (blue-900 at 40% at night), with `aria-current`. Never a side bar.
- **Ticked row:** a filled checkbox only, so bulk selection never looks like the open row. While anything is ticked, the bulk toolbar takes the place of the list header.
- **Keyboard:** one row is in the tab order; Up, Down, Home and End move it and the pane follows.
- **Paging:** the next page of rows loads on its own as the list end comes into view. A centered line under the list gives the count (`aria-live="polite"`, 14px, gray-600), and a failed load shows a red `role="alert"` line there with a retry. The page-size control stays beneath it and wraps on narrow widths.

### Reading Pane

- **Header:** pinned, with the title, the favorite toggle, Copy (the single blue action) and the "…" menu. "Move to Trash" is last, in Danger Red, after a divider.
- **Placeholders:** a "Fill in placeholders" panel above the text, one 16px field per distinct token. In the text, placeholders still to fill are highlighted amber and show the token; filled values are blue. The text itself is the second cue, never color alone.
- **States:** nothing selected, loading, not found, offline and skill summary are centred messages with a heading and at most one action. Not found reads the same for unknown, forbidden, trashed and malformed addresses.

### Header

One server-rendered shell macro (`../../src/web/templates/macros/app_shell.html`) draws the same header on every signed-in page, settings and admin pages included. Sign-in pages keep their own minimal frame and never show a partial shell. There is no per-page header and no "Back to main menu" link.

- **Style:** Paper band (Night Surface at night) with a 1px Hairline bottom border and no shadow, 64px high from 768px and 60px below. Left to right: the logo mark (40px, 8px radius, 2px gray-400 border; the brand name beside it only from 1280px), the primary navigation, then a right-aligned group of New, Settings and Account.
- **Top-level controls:** the four primary items, New, one Settings trigger and one Account trigger, and nothing else.
- **New:** Action Blue with white text in the library when the pane offers no primary action. Neutral when the page or pane owns the primary action. It has a 6px radius, 14px semibold, 40px high (44px below 768px), with a plus icon and, from 768px, a chevron. It opens a short menu: New Prompt and Import skill. On library views those two items are the existing buttons; on every other page they are links to `/prompts/new` and `/?new=skill`. In forced-colors mode it gains a 1px ButtonText border.
- **Settings and Account:** bar-style disclosure triggers, not filled buttons: icon, label and a small chevron, with the same hover and current cues as primary items. The Account trigger leads with a 28px round user mark (Mist fill, 1px gray-400 border); with authentication off it becomes a Language trigger with a globe. The labels show from 1280px; between 768px and 1279px they are screen-reader-only text, so the trigger is icon-only and its accessible name is unchanged.
- **Admin sections band:** on `/admin/*` only, at every width, directly under the bar: Mist fill (gray-700 at night), 1px Hairline top border, an "Admin" label (from 768px) and Users, Sessions and Observability as bar-style items. Below 768px they are three equal 48px tabs, and a long label wraps instead of widening the band.
- **Skip link:** first tab stop on every page; Link Navy fill, white text, 6px radius, clipped away until focused.
- **Icons:** one inline SVG sprite per page, 20px, 1.75px stroke, `currentColor`, always decorative (`aria-hidden`); no icon font and no glyph characters.

### Navigation

- **Primary items (desktop, from 768px):** Library, Favorites, Shared with me, Skills, in that order, as real links in a `nav` labelled Primary. 14px medium gray-700 text (gray-300 at night) over a transparent 2px bottom border, top corners rounded 6px, 8px gap to the icon, 12px side padding from 1024px (8px below). Hover fills Mist with Ink text (gray-700 and gray-100 at night). Icons appear from 1024px; below that the items are text only. Shared with me is omitted when authentication is off.
- **Current location:** `aria-current="page"` on the matching item. Cue: semibold, Ink text and a 2px Action Blue underline (blue-300 at night, so it holds 3:1 on both the header and the Admin sections band); in forced-colors mode the underline becomes `Highlight`. On a settings or admin page the Settings trigger carries `data-section="current"` and gets the same cue. Pages outside the four views (a prompt opened in place, the 404) mark nothing.
- **Settings menu:** a disclosure (`button[aria-expanded]` revealing a list of links), not an ARIA menu. Organize (Categories, Tags), separator, Import/Export, Backups, Profile, Admin (in the DOM hidden, revealed by the role check, visible on admin pages), separator, Documentation (opens the documentation site in a new tab, trailing external-link icon).
- **Account menu:** user name and role block, Profile, a Language group of four `aria-pressed` buttons (English, Français, Español, Deutsch) and Log out. With authentication off it holds only the Language group.
- **Menu panels:** right-aligned 4px below the trigger, Paper (Night Surface), 1px Hairline, 8px radius, 6px padding, `shadow-lg`, 272px minimum width (New menu 192px). Rows are 40px high with 6px radius, 12px gap, 14px medium text; hover fills gray-100 (gray-700 at night). Group labels ("Organize", "Language") are 12px medium gray-600 in sentence case. Current row: semibold plus a trailing check icon. Pressed language row: check icon.
- **Keyboard:** Enter or Space opens a menu and focus stays on the trigger; arrows, Home and End move between items; Escape closes and returns focus to the trigger; Tab leaves without a trap; an outside click closes. Online-only destinations carry `data-requires-online` and stay real links.
- **Mobile (below 768px):** a compact bar replaces the desktop bar: logo mark, a search toggle (library views only), New, and a 44px square menu button (Mist fill, 6px radius). The primary nav and both menus are hidden. The menu button opens a drawer sliding from the right: 324px wide (85vw at most), Paper (Night Surface), 1px Hairline left border, `shadow-xl`, a 50% black scrim, 300ms ease-in-out slide that is removed under reduced motion. It is a modal dialog with a focus trap, Escape and outside-tap close, and `inert` while closed.
- **Drawer content:** the same destinations, groups and order as the desktop bar: primary items, the Settings group (Organize, then Import/Export, Backups, Profile, Admin), Account (a four-up segmented EN, FR, ES, DE control and Log out) and Documentation. Rows are at least 44px high, 15px medium. Current row: Tint Blue fill (blue-900 at 40% at night), semibold, trailing check icon, and a 2px `Highlight` outline in forced-colors mode. On admin pages the Admin row expands into indented Users, Sessions and Observability rows.
- **In-page tabs (outside the shell):** a 2px bottom border: blue-500 with blue-600 text when active, transparent with gray-600 text otherwise (gray-300 border on hover).

### Trash

Open Trash from Settings or the mobile drawer. A dialog lists deleted prompts and skills in hairline-separated rows. Restore is neutral and permanent deletion uses a red outline and a confirmation. Loading, empty, and error states appear inside the dialog.

### Version History

The reading pane’s History tab pairs a version timeline with an inline snapshot comparison. The pressed timeline entry has a tinted fill and full outline. At widths below 1024px the timeline stacks above the comparison. Confirm restoration inline and add a new version to the timeline.

### Backups and Admin Users

Backups keeps creation and the available list visible. Maintenance, scheduling, encryption, cloud storage, and statistics use native disclosures with a chevron. Create Backup is blue. Cleanup and deletion use the danger role. Row-level Restore and other supporting controls are neutral. Warning notices have a full border and prose stays within about 72ch.

Admin Users puts filters and the user list before statistics and two-factor policy. Below 1024px, each row reflows into a record with the username and email above the role, status, and wrapping action buttons. The table keeps its column headers for assistive technology.

Admin Observability shows endpoint traffic for the last 24 hours as one table inside a keyboard-focusable, horizontally scrolling region with a hairline border and an 8px radius. Routes are monospace row headers, figures are right-aligned with tabular numerals, and the header row is a Mist band. The window and last-refresh time sit above the table. Partial-data notices use an amber tint. Unavailable and empty states are bordered messages in place of the table.

### Modal

- **Style:** centered 8px-radius panel on a 50% black scrim, shadow-lg, close control top right with a visible focus ring.

### Named Rules

**The Never-Color-Alone Cue Rule.** Current location is always `aria-current` plus a non-color mark: bold and a 2px underline in the bar, bold and a check in menus, tint, bold and a check in the drawer, `Highlight` in forced-colors mode.

**The Single Blue Control Rule.** Reserve filled blue for the active surface’s primary action. New uses a neutral fill when the page or pane owns that action.

## Do's and Don'ts

### Do:

- **Do** use Action Blue (#1d4ed8) for the single primary action in a view.
- **Do** keep surfaces flat; separate them with hairline borders and tonal fills.
- **Do** use `focus-visible` styling and the 3px Focus Blue outline on every interactive element.
- **Do** ship every new UI string through i18n and check it in light and dark mode.
- **Do** reuse the components exported from `../../src/web/static/ts/components/index.ts` before writing new markup.
- **Do** render every signed-in page through the one `../../src/web/templates/macros/app_shell.html` shell, and mark the current location with `aria-current` plus a bold, underlined or checked cue.

### Don't:

- **Don't** add shadows to resting cards, inputs or buttons.
- **Don't** use primary-500 blue (#3b82f6) for white-on-blue text; it misses contrast.
- **Don't** introduce a second typeface or a new accent hue.
- **Don't** use custom CSS where a Tailwind utility exists.
- **Don't** signal state with color alone.
- **Don't** add a per-page header, a second filled blue control to the shell, or a "Back to main menu" link.
