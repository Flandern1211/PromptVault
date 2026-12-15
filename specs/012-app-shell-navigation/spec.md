# Feature Specification: App Shell with Persistent Navigation

**Feature Branch**: `012-app-shell-navigation`

**Created**: 2026-12-04

**Status**: Implemented

**Input**: User description: "GitHub issue #150 — feat: App shell with persistent navigation. One shell on every page, admin included: primary navigation (Library, Favorites, Shared with me, Skills) as URL-addressable views of the library, a settings group (Organize, Import/Export, Backups, Profile, Admin for admins), an account menu (language, profile, log out), 'New' as the single primary action, real links with a non-colour current-location indicator, a drawer on mobile, and no more 'Back to main menu' links."

## Context

Today the top of each page is built differently:

- The main page header holds eight buttons of equal visual weight.
- Secondary pages (categories, tags, import/export, backups) are reached from that header and left through a "Back to main menu" link.
- The admin pages use their own header, titled "PromptVault Admin".
- Header actions are buttons that run script, so they cannot be opened in a new tab, bookmarked or shared.
- "Favorites" and "Shared with me" are checkboxes in the search options, next to "Case sensitive". They are filters, not places, so they have no address and a reload loses them.

This feature gives the application one shell, the same header and navigation on every page. It turns the views people think of as places (Library, Favorites, Shared with me, Skills) into addressable pages and moves management pages into a clearly separate settings group. It is a structural change to navigation and page chrome. It adds no new data and does not change what any page does once opened.

**Design gate**: the issue requires a mockup of the shell (primary navigation, settings group, account menu) at desktop width and at 390 px, including the mobile drawer, to be agreed before implementation starts. The plan phase MUST NOT begin until that mockup is approved (see FR-022). The proposed mockup is [mockup/index.html](mockup/index.html), approved by the project owner on 2026-12-04.

**Out of scope**:

- Merging the categories and tags management pages. That is #159. At first, "Organize" links the two existing pages.
- Redesigning the content of any page below the shell, other than removing the view choices from the search options.
- Changing which users may reach which pages. Existing access rules stay as they are.

## Clarifications

### Session 2026-12-04

- Q: Should the Library view list skills alongside prompts, or only prompts? → A: The Library view lists prompts and skills together, as today, with the Skill marker. Skills is a focused subset of it.
- Q: Do sign-in, registration and other signed-out pages render the shell? → A: No. They keep a minimal frame with no navigation. The shell applies to every page of the signed-in application, and to the same pages when authentication is disabled.
- Q: What happens to the admin area's own page navigation inside the shared shell? → A: The admin area keeps a secondary navigation for its own pages, under the shared shell. It uses the same non-colour current-page cue.
- Q: Should existing links that use the old Favorites and Shared with me filters redirect to the new views? → A: Yes. Any existing address that encodes those filters redirects to the matching view and keeps the other filters.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Move between views with a persistent, consistent shell (Priority: P1)

A signed-in user opens any page (the library, a settings page or an admin page) and sees the same header and navigation. The primary navigation offers Library, Favorites, Shared with me and Skills. The user chooses one and lands on that view of the library. They never need a "Back to main menu" link, because the navigation is always there.

**Why this priority**: This is the core of the request. It removes the eight-button header, the per-page header variants and the back links, and it is the base that every other story builds on.

**Independent Test**: Open the library, a settings page and an admin page in turn. On each, confirm the same shell renders, that the four primary items are present, and that no "Back to main menu" link exists anywhere.

**Acceptance Scenarios**:

1. **Given** a signed-in user on any page, including admin and settings pages, **When** the page loads, **Then** the page shows the same shell: the same primary navigation, settings group and account menu, in the same positions.
2. **Given** the user is on a settings page, **When** they choose "Library" in the primary navigation, **Then** they arrive at the library without using a back link.
3. **Given** any signed-in page, **When** the user looks for "Back to main menu", **Then** no such link exists on any page.
4. **Given** an admin user, **When** they open an admin page, **Then** the header is the shared shell, not a separate "PromptVault Admin" header, and the page still makes clear that it is an admin area.
5. **Given** "New" is available to the user, **When** they view the shell, **Then** "New" appears as the single, most prominent action and no other header item competes with it.

---

### User Story 2 - Open Favorites, Shared with me and Skills as their own addressable views (Priority: P1)

A user chooses Favorites, Shared with me or Skills from the navigation. Each opens the library showing only that view, at its own URL. They can reload the page, bookmark it, or send the link to another browser tab, and the same view appears.

**Why this priority**: Turning filters into places is the second half of the issue's value. Without addressable views, the shell would only rearrange buttons.

**Independent Test**: From the navigation open Favorites, reload the page and confirm the same view remains. Repeat for Shared with me and Skills. Copy each URL into a new tab and confirm it opens the same view.

**Acceptance Scenarios**:

1. **Given** the user is on the library, **When** they choose Favorites, **Then** the library shows only favorited items and the address changes to one that identifies the Favorites view.
2. **Given** the user is on the Favorites view, **When** they reload the page, **Then** the Favorites view is shown again.
3. **Given** the user chooses Shared with me, **When** the view loads, **Then** it lists only items other users have shared with them, at its own address that survives a reload.
4. **Given** the user chooses Skills, **When** the view loads, **Then** it lists only skill items, at its own address that survives a reload.
5. **Given** the user is on one of these views, **When** they use the browser's back and forward buttons, **Then** they move between the views they visited in order.
6. **Given** the user is on one of these views and runs a search or applies a category or tag filter, **When** results appear, **Then** they are limited to that view.
7. **Given** the search options, **When** the user opens them, **Then** "Favorites" and "Shared with me" no longer appear there, and "Case sensitive" and the other search options sit apart from any view choice.

---

### User Story 3 - Open any navigation item in a new tab, and always know where I am (Priority: P1)

A user wants to keep the library open and look at Backups in another tab. Every navigation item is a real link, so a middle-click or the "open in new tab" menu works and the destination loads fully. On every page, the navigation shows which item is the current location in a way that does not depend on colour alone, and assistive technology announces it.

**Why this priority**: Real links and a non-colour current-location marker are accessibility and usability requirements stated in the acceptance criteria. They are cheap to build in from the start and costly to retrofit.

**Independent Test**: Middle-click each navigation item and confirm a new tab opens at the right page. On each page, check that exactly one item is marked current, that the marker survives a greyscale view, and that a screen reader announces the item as the current page.

**Acceptance Scenarios**:

1. **Given** any navigation item, **When** the user opens it in a new tab through the browser, **Then** the new tab loads the destination page with the full shell.
2. **Given** any page that corresponds to a navigation item, **When** it renders, **Then** exactly one navigation item is marked as the current location.
3. **Given** the current-location marker, **When** the page is viewed in greyscale or by a user who cannot distinguish colours, **Then** the current item remains identifiable through a non-colour cue such as weight, an underline or an edge indicator.
4. **Given** a screen reader user, **When** they reach the current navigation item, **Then** it is announced as the current page.
5. **Given** a page that is not itself a navigation item, such as a prompt detail page opened from the library, **When** it renders, **Then** the navigation marks the section it belongs to as current, or marks nothing, and never marks a wrong item.
6. **Given** the user navigates by keyboard only, **When** they tab through the shell, **Then** every item is reachable in a logical order and shows a visible focus indicator.

---

### User Story 4 - Reach settings and account actions from clearly separated groups (Priority: P2)

A user finds management pages under one settings group: Organize (categories and tags), Import/Export, Backups and Profile. An admin also sees Admin there. Language, profile and log out live in an account menu. Non-admin users never see the Admin entry.

**Why this priority**: It completes the information architecture, but the shell already delivers most of its value with Stories 1 to 3. It can ship after them.

**Independent Test**: Sign in as a regular user and as an admin. Confirm the settings group lists the expected items for each, that Admin appears only for the admin, and that the account menu offers language, profile and log out.

**Acceptance Scenarios**:

1. **Given** a signed-in regular user, **When** they open the settings group, **Then** they see Organize, Import/Export, Backups and Profile, and do not see Admin.
2. **Given** a signed-in admin user, **When** they open the settings group, **Then** they also see Admin.
3. **Given** the user chooses Organize, **When** the page opens, **Then** they reach the existing categories and tags management pages, either through two links or a single entry that leads to both. Merging them is outside this feature.
4. **Given** the account menu, **When** the user opens it, **Then** it offers language selection, profile and log out.
5. **Given** the user changes the language in the account menu, **When** the page reloads, **Then** the whole shell appears in the chosen language.
6. **Given** the user chooses log out, **When** the action completes, **Then** the session ends as it does today.
7. **Given** a deployment with authentication disabled, **When** the shell renders, **Then** items and menus that require an account (account menu, Shared with me, Admin) are hidden or adapted exactly as the current header hides them.

---

### User Story 5 - Use the same navigation on a phone (Priority: P2)

On a narrow screen (390 px), the full navigation does not fit in a row. A control opens a drawer that holds the same items as on desktop: primary navigation, settings group and account items. Opening any item works as on desktop. The page never scrolls sideways.

**Why this priority**: Mobile parity is an acceptance criterion, but a working desktop shell already serves most sessions, and the project has an existing mobile drawer to build on.

**Independent Test**: At 390 px width, open each page type. Confirm the page has no horizontal scroll, the drawer opens and closes, and it lists the same items, in the same groups, as desktop.

**Acceptance Scenarios**:

1. **Given** a viewport of 390 px, **When** any page loads, **Then** the page has no horizontal scrolling.
2. **Given** a viewport of 390 px, **When** the user opens the drawer, **Then** it exposes every item available on desktop: the four primary views, the settings group (with Admin for admins) and the account items.
3. **Given** the drawer is open, **When** the user chooses an item, **Then** they go to that destination and the drawer is closed on arrival.
4. **Given** the drawer is open, **When** the user presses Escape, taps outside it, or uses its close control, **Then** it closes and focus returns to the control that opened it.
5. **Given** the drawer is open, **When** the user navigates by keyboard or screen reader, **Then** focus stays inside the drawer until it is closed, and its open or closed state is announced.
6. **Given** the viewport width changes across the breakpoint while the drawer is open, **When** the layout switches to desktop, **Then** the drawer closes and the desktop navigation shows without a broken state.

---

### User Story 6 - Everything appears in every supported language, with up-to-date snapshots (Priority: P3)

Every new or changed label (navigation items, settings group, account menu, drawer controls, accessibility labels) exists in all four supported languages. Existing template snapshot tests reflect the new shell.

**Why this priority**: It is required for completion (the project supports four locales), but it adds no new behaviour of its own.

**Independent Test**: Switch to each of the four languages and visit one page of each type. Confirm no label shows a missing-translation placeholder or a raw key, and confirm the template snapshot tests pass against the regenerated snapshots.

**Acceptance Scenarios**:

1. **Given** each of the four supported languages, **When** the user views the shell, **Then** every label, tooltip and accessible name is translated.
2. **Given** the project's translation-completeness checks, **When** they run, **Then** no key used by the shell is missing from any locale.
3. **Given** the template snapshot tests, **When** they run after the change, **Then** they pass against snapshots regenerated for the new shell.

---

### Edge Cases

- A deployment with authentication disabled sees a shell without account-only items, never a broken or empty menu.
- A signed-out visitor sees only the minimal frame on sign-in and related pages. Signing in lands them in a page with the full shell.
- A non-admin user who types an admin address directly keeps today's access behaviour. The shell does not weaken it, and it does not reveal the Admin entry.
- The Favorites view is empty: the page shows an explicit empty state that explains what favoriting does, rather than a blank list.
- Shared with me is empty: the empty state explains that nothing has been shared yet.
- Skills is empty: the empty state points to importing a skill.
- An old bookmark or link to the library with a favorites or shared filter in the address (if such addresses exist today) redirects to the matching view with other filters kept (FR-007a).
- The user is offline or the connection is poor (the header currently routes some actions through an online check): navigation items that need the network behave as they do today, and the shell still renders.
- A very long username or a long translated label (German, French) does not overflow or push the shell out of its row, and no label is cut off without an accessible full name.
- Browser zoom to 200 % or large system text does not hide navigation items or force horizontal scrolling.
- Users with reduced-motion preferences get a drawer without animation.
- The dark theme and the light theme both show the current-location marker with sufficient contrast.
- Opening a prompt from Favorites and then going back returns to the Favorites view, not the main library.
- A page that loads slowly still renders the shell first, so the user can navigate away.
- A screen reader user switching from Library to Favorites loads a new page: the new document title and the page heading name the view, and focus starts at the top of the page, as on any page load. Within a view, a search or filter change announces the new result count without moving focus.
- Both the desktop navigation and the drawer exist in the page: only the one in use is reachable by keyboard and screen reader.
- Forced-colors mode strips background colours: the current-page marker and focus ring must still be visible.
- Keyboard shortcuts introduced for navigation elsewhere in the app (for example the recent shortcuts work) keep working and do not collide with the new shell.

## Requirements *(mandatory)*

### Functional Requirements

**Shell**

- **FR-001**: Every page of the signed-in application, including settings and admin pages, MUST render the same shell: a shared header with primary navigation, settings group and account menu. Pages shown to signed-out visitors (sign-in, registration, two-factor and password pages) are excluded: they keep a minimal frame with no navigation, and MUST NOT show an empty or partial shell. When authentication is disabled, the application pages render the shell as usual.
- **FR-002**: The separate "PromptVault Admin" header MUST be removed. Admin pages MUST use the shared shell and MUST still make clear to the user that they are in the admin area.
- **FR-002a**: Within the admin area, a secondary navigation for the admin pages (for example users and sessions) MUST appear under the shared shell. It MUST use real links, the same current-page semantics and non-colour cue as the primary navigation (FR-018, FR-019), and an accessible name that distinguishes it from the primary navigation. In the mobile drawer, the admin pages appear under the Admin entry.
- **FR-003**: All "Back to main menu" links MUST be removed from every signed-in page. (The four signed-out pages still render one in their mobile drawer: see Known deviations.)
- **FR-004**: "New" MUST remain the single, visually primary action in the shell. No other shell item may use the same emphasis.
- **FR-005**: The shell MUST NOT hold more than the primary navigation items, one settings group entry point, one account menu entry point and the "New" action as top-level controls. This replaces the current eight equal-weight buttons.

**Primary navigation and views**

- **FR-006**: The primary navigation MUST offer, in this order: Library, Favorites, Shared with me, Skills. The Library view lists every item, prompts and skills together, with skills carrying their existing Skill marker. Favorites, Shared with me and Skills are subsets of it.
- **FR-007**: Favorites, Shared with me and Skills MUST each be a view of the library with its own URL. Loading that URL directly, or reloading the page, MUST show that view.
- **FR-007a**: Any existing address that encodes the old Favorites or Shared with me filter MUST redirect to the matching view and keep the other filters (search text, category, tag). If no such address exists today, this requirement is satisfied trivially.
- **FR-008**: Browser back and forward MUST move between visited views without a full loss of state.
- **FR-009**: Search, category and tag filtering MUST apply within the currently selected view.
- **FR-010**: Favorites and Shared with me MUST be removed from the search options. "Case sensitive" and the other search options MUST NOT appear alongside view choices.
- **FR-011**: Each view MUST show a meaningful empty state when it has no items.
- **FR-012**: The Shared with me item MUST be hidden when authentication is disabled or the visitor is not signed in, matching how the current filter is hidden. In that mode a direct request for the Shared with me address redirects to the Library.

**Settings group and account menu**

- **FR-013**: The settings group MUST contain Organize (categories and tags), Import/Export, Backups and Profile, and, for admins only, Admin.
- **FR-014**: Organize MUST give access to both existing categories and tags management pages. The two pages are not merged by this feature.
- **FR-015**: The Admin entry MUST be shown only to users who are allowed to access admin pages. Hiding it is a convenience and MUST NOT replace the existing access checks.
- **FR-016**: The account menu MUST offer language selection, profile and log out.
- **FR-017**: Existing external or documentation links in the current header MUST remain reachable from the new shell in a place consistent with these groups, or be explicitly dropped in the approved mockup.

**Links and accessibility**

- **FR-018**: Every navigation item that leads to a page MUST be a real link that works with the browser's "open in new tab", "copy link" and middle-click behaviour. Items that only toggle a menu or a drawer are the sole exception.
- **FR-019**: The current location MUST be indicated on the matching navigation item through the standard current-page semantics for assistive technology and through a visual cue that does not rely on colour alone.
- **FR-020**: The shell MUST be fully operable by keyboard, with a visible focus indicator on every control and a logical focus order. A "skip to content" link MUST let keyboard users bypass the shell.
- **FR-021**: All interactive shell controls MUST have accessible names, and menu or drawer controls MUST expose their expanded or collapsed state.

**Design gate and mobile**

- **FR-022**: Before implementation planning starts, a mockup of the shell at desktop width and at 390 px, including the settings group, the account menu and the mobile drawer, MUST be reviewed and approved by the project owner. The approved mockup is the reference for layout details this specification leaves open.
- **FR-023**: At a viewport of 390 px, a drawer MUST expose the same items as the desktop shell, in the same groups, and no page may scroll horizontally.
- **FR-024**: The drawer MUST open and close by touch, keyboard and the Escape key, MUST trap and restore focus, and MUST honour the reduced-motion preference.

**Accessibility (target: WCAG 2.2 level AA)**

- **FR-027**: The shell MUST meet WCAG 2.2 level AA. Where the project's automated accessibility thresholds are stricter, those apply.
- **FR-028**: The primary navigation and the Admin sections navigation MUST be exposed as labelled navigation landmarks, with the shell in a header landmark and the page content in a single main landmark. The Settings and Account menus MUST be labelled disclosure groups of links that expose their expanded or collapsed state. The desktop navigation and the drawer MUST NOT both be exposed to assistive technology at the same time: whichever is not in use MUST be removed from the accessibility tree and the tab order.
- **FR-029**: The settings group and the account menu MUST have defined keyboard behaviour: Enter or Space opens them, Escape closes them and returns focus to the control that opened them, arrow keys move between items, and Tab leaves the menu without trapping focus.
- **FR-030**: Each view and each page MUST set a distinct document title that names the current view or page. When the user switches between the library views, the new view and its result count MUST be announced to screen reader users without moving focus unexpectedly.
- **FR-031**: Every touch and pointer target in the shell MUST be at least 24 by 24 CSS pixels with adequate spacing. In the mobile drawer, targets MUST be at least 44 by 44 CSS pixels.
- **FR-032**: The shell MUST reflow without horizontal scrolling at a viewport width of 320 CSS pixels and at 400 % zoom, and no navigation item may be hidden by sticky headers or overlays when it receives focus.
- **FR-033**: The current-location cue and the focus indicator MUST remain visible in forced-colors (high contrast) mode, and text and indicators MUST meet AA contrast in both light and dark themes.
- **FR-034**: When the user changes language, the page's declared language MUST change to match, so screen readers pronounce the shell correctly.

**Localisation and tests**

- **FR-025**: Every new or changed string, including accessible names, MUST exist in all four supported locales. This includes the document titles of the four library views, which are set from the translations once the language is loaded; the static English title in the page source is only the fallback before that.
- **FR-026**: Template snapshots affected by the new shell MUST be regenerated, and the existing test suites and coverage gates MUST continue to pass.

### Key Entities *(include if feature involves data)*

- **Navigation item**: A destination in the shell. It has a label, a destination address, a group (primary, settings or account), a visibility rule (everyone, signed-in users, admins) and a current-location state.
- **Library view**: A named, addressable subset of the library (all items, favorites, shared with me, skills). It has its own address and an empty state. It combines with the existing search, category and tag filters.
- **Shell**: The shared page frame that contains the navigation items, the "New" action and the account menu, and renders identically on every page.

No data is added, changed or migrated.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100 % of application pages, including every admin and settings page, render the same shell, checked by an automated test that visits each page type.
- **SC-002**: The number of top-level controls in the header drops from 8 equal-weight buttons to at most one primary action, four primary navigation items, one settings entry point and one account entry point.
- **SC-003**: A user can reach any settings page, and the Admin area, from any other page in at most two interactions, with no back link needed. A further admin page is one more interaction through the Admin sections navigation.
- **SC-004**: Favorites, Shared with me and Skills each keep their view after a reload and when their address is opened in a new tab, in 100 % of automated checks.
- **SC-005**: 100 % of navigation items that lead to a page open correctly in a new tab.
- **SC-006**: In an automated accessibility check of every page type, the shell reports no violations, and exactly one item is marked as the current page wherever the page belongs to a navigation item.
- **SC-007**: At a 390 px viewport, no page has horizontal overflow, and the drawer lists exactly the same destinations as the desktop shell.
- **SC-008**: All shell strings are present in all four locales, with zero missing-key failures in the translation checks.
- **SC-010**: A manual pass with a screen reader on at least one desktop and one mobile platform (for example VoiceOver on macOS and iOS) completes these tasks without sighted help: reach Favorites, open Backups, switch language and log out. The pass covers the desktop shell and the drawer.
- **SC-009**: In a hands-on check with the approved mockup, a first-time user finds Backups, Favorites and log out on the first try without guidance.

## Assumptions

- The four supported locales are the ones the application ships today. No new language is added.
- A Skills view builds on the existing skill item type from feature 011. The library listing already filters by item type, so no new listing filter is needed.
- The existing mobile drawer can be reworked into the shell's drawer instead of being kept as a second, separate navigation.
- "Library" means the unfiltered list of all items (prompts and skills), which today is the main page.
- The deployment may run with authentication disabled. In that mode the shell hides account-only items exactly as the current header does.
- Visible item order inside the settings group and the exact visual treatment (icons, spacing, how the account menu is revealed) come from the approved mockup and are not decided in this specification.
- Merging the categories and tags pages is tracked separately as #159 and is not blocked by or dependent on this feature.
- Existing access control for admin and other protected pages is unchanged. The shell only reflects it.
- Where existing keyboard shortcuts overlap with new navigation controls, the existing shortcuts are kept and the shell adapts.

- Terms: the "Settings group" and the "Settings menu" are the same control. "Back to main menu" in this spec is the link the code calls "Back to Main" (`nav.backToMain`).

## Open Questions

None. The three layout questions were settled by the approved mockup (2026-12-04):

- The desktop navigation is a top bar, not a side rail.
- Organize is a group of two links (Categories, Tags) in the Settings menu until #159 merges the pages.
- Documentation and any external link move to the foot of the Settings menu as an external link.
- The admin secondary navigation is a band under the shared bar (FR-002a).
- Shipped deviation: the labelled bar (brand name, Settings and Account labels) shows from 1280 px; from 768 to 1279 px the bar is icon-only, with the labels kept as screen-reader text (research R10).

## Known deviations

Verified against the code on 2026-12-09.

- **"Back to Main" on signed-out pages**: resolved. The mobile drawer of the four signed-out pages (`auth/login.html`, `auth/register.html`, `auth/forgot-password.html`, `auth/reset_password.html`) used to render a "Back to Main" button that went to `/` and so back to sign-in. `minimal_drawer` no longer renders it, the key `nav.backToMain` is removed from all four locale files, and `tests/integration/test_shell_markup.py` asserts that no page renders it.
- **Settings menu has a Trash entry** (added by 013): `/?open=trash` sits under Organize in the Settings menu and the drawer. Categories and Tags links are shown to editors and admins only (security fix in 1.19.0).
- **Sign-in redirect keeps the target**: a signed-out request to a library address redirects to `/auth/login?next=<path>` when the path is an allowed return path (014), not always to plain `/auth/login`. `/` still redirects to `/auth/login`.
- **More library addresses** (014): `/prompts/{ref}`, `/favorites/prompts/{ref}` and `/shared/prompts/{ref}` also render the library with `data-library-view` and a selected prompt.
- **Locale key parity**: `en.json` and `de.json` hold the same 1,029 keys. `fr.json` and `es.json` hold 1,034: five extra plural keys with the `_many` suffix (`library.pane.promptLength_many`, `library.row.moreTags_many`, `search.resultsCountWithTotal_many`, `search.resultsCount_many`, `views.resultCount_many`), because French and Spanish have a CLDR `many` plural category that English and German lack. `locale-parity.test.ts` checks that every template key resolves in each locale and that each locale defines every plural category its `Intl.PluralRules` reports for the two `search.*` counts. It does not require identical key sets, and it does not cover the `views.resultCount` and `library.*` plurals. The shell's own keys are complete in all four locales.
