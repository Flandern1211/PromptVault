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

# Design System: PromptVault

<!-- impeccable:design-map -->

**The Quiet Archive** uses flat surfaces, hairline borders, and Outfit throughout.

- Use one filled Action Blue control per view. New leads the library until the reading pane presents a primary action. On settings and admin pages, New is neutral.
- Meet WCAG AA contrast and give keyboard focus a visible 3px outline.
- Keep form controls at 16px. Use shadows for overlays.
- Render signed-in pages through the [shared shell](../src/web/templates/macros/app_shell.html). Mark the current location with `aria-current` and an underline or check.
- Show the library as rows beside a reading pane. The open row has a tinted fill and outline. A filled checkbox marks a row selected for bulk actions. Below 1024px an open prompt takes the screen, with Copy docked at the bottom.
- Open Trash from Settings. The dialog lists deleted prompts and skills, with quiet Restore controls and red permanent-delete controls. Confirm permanent deletion before removing an item.
- Show History in the reading pane. The selected version is pressed in the timeline and its comparison opens inline. Stack the timeline above the comparison below 1024px. Confirm a restore inline and create a new version.
- Show backup creation and available backups by default. Put maintenance, scheduling, encryption, cloud storage, and statistics behind keyboard-operable disclosures.
- Put the users list before statistics and policy settings. Below 1024px each table row wraps into a record, keeping the role, status, and actions in view.
- Use outlined category chips with neutral fills. Use full borders on notices, cap prose at about 72ch, and change color on hover while keeping controls at a stable size.
- In prompt text, highlight placeholders still to fill in amber and filled values in blue.
- Show admin Observability as one table in a focusable, scrolling region: monospace routes, right-aligned tabular figures.
- Load further library rows as the list end comes into view, with a polite count line and an alert line when loading fails.
- Reuse shared components, translate new copy, and check light and dark modes. Dark follows the System, Light or Dark profile choice.

[Full design guide](.impeccable/design-full.md)

[Current screenshot gallery](../README.md#screenshots-and-gallery)
