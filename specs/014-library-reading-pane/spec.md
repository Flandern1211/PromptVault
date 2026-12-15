<!-- SPDX-License-Identifier: MPL-2.0 -->

# Feature Specification: Library as a List with a Reading Pane, and a URL per Prompt

**Feature Branch**: `Medenor/feat-library-as-a-list-with-a-reading-pane-and-a` (Orca-managed branch, allowed by constitution 1.1.0 Development Workflow 1; spec-kit resolves this feature through `.specify/feature.json`)

**Created**: 2026-12-08

**Status**: Implemented

**Input**: [GitHub issue #151](https://github.com/Medenor/PromptVault/issues/151), structural change 1 of the UX/UI critique of 2026-11-28 (Nielsen score 22/40), answering the P1 finding "a prompt has no home".

## Context

Today the library is a grid of cards. Each card shows a truncated body and five to six controls. A prompt's actions are split across the card, "Read more", the "…" menu and up to three stacked dialogs. A prompt has no address, so it cannot be linked, bookmarked or reopened after a reload. People scan prompts by title, and the grid does not help them do that.

This feature replaces the grid with a two-pane library, like a mail client: a compact list on the left and the selected prompt in full on the right. Each prompt gets its own address.

Later issues build on this pane: editing in the pane (#152), a History tab (#153), a Sharing tab (#154) and skills in the pane (#155). Until they land, the matching actions open today's dialogs and views.

## Clarifications

### Session 2026-12-08

- Q: Where does a signed-out user land after signing in from a prompt address? → A: On the requested prompt. Sign-in accepts a return address limited to same-site library paths; anything else falls back to the library.
- Q: Where do the placeholder fields sit in the pane? → A: In a "Fill in placeholders" panel above the prompt text.
- Q: How dense are list rows? → A: Two lines: title, favourite star and date; then skill marker, category and tags.
- Design gate (FR-041): the mockup `mockup/library-reading-pane.html` was agreed on 2026-12-08, with its six decisions: favourite toggle in the pane only; filters as a sidebar from 1280 px, a toolbar from 1024 to 1279 px and today's Filters sheet below; distinct looks for the open row and bulk-ticked rows; amber for open placeholders and blue for filled values in the text; "Move to Trash" as the menu label; pane text capped at 760 px and centred.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Scan the list and read a prompt in full (Priority: P1)

A user opens the library and sees one compact row per item. They scan titles, pick a row, and the full prompt appears beside the list without a dialog. They can fill its placeholders and copy it from the same place.

**Why this priority**: This is the core change. It removes the truncated cards, "Read more" and the stacked dialogs from the most frequent task: find a prompt and copy it.

**Independent Test**: In a library of about 30 prompts at desktop width, select several rows in turn and check that each shows its full content, metadata and actions in the pane. Copy a prompt with placeholders and one without, and compare the clipboard with today's behaviour.

**Acceptance Scenarios**:

1. **Given** a library with prompts, **When** the user selects a row, **Then** the pane shows that prompt's full title, full content, category, tags, current version, last updated date and owner, and no dialog opens.
2. **Given** a selected prompt with no placeholders, **When** the user activates Copy, **Then** the full content is copied and the same success feedback as today appears.
3. **Given** a selected prompt with placeholders, **When** the pane is shown, **Then** one labelled field per distinct placeholder appears inline in the pane, and **When** the user fills some fields and activates Copy, **Then** the copied text has the filled values substituted and unfilled placeholders left as written, the same as today's dialog.
4. **Given** a selected prompt, **When** the user opens its "…" menu, **Then** they find Edit, Copy+Version, History, Share and Delete, limited to the actions their permissions allow, and Edit, History and Share open today's editor and dialogs.
5. **Given** a selected prompt, **When** the user activates Delete and confirms as today, **Then** the prompt moves to Trash with the existing Undo notification, its row leaves the list, and the pane shows the nothing-selected state.
6. **Given** a selected prompt, **When** the user edits it through Edit and saves, **Then** the pane and its row show the saved values without a reload.
7. **Given** a selected prompt, **When** the user toggles its favourite flag from the pane, **Then** the flag changes in the pane and in its row.

---

### User Story 2 - Link to a prompt and keep the selection across navigation (Priority: P1)

Each prompt has its own address. A user can bookmark it, paste it to a colleague who has access, reload the page, or use the browser's Back and Forward buttons, and the library shows the same selection.

**Why this priority**: It answers the critique's P1 finding directly: without an address, a prompt cannot be linked, bookmarked or reopened.

**Independent Test**: Select prompt A, then B, then C. Use Back twice and Forward once and check the pane each time. Reload and check that C is still selected. Paste A's address into a new tab and check that A opens. Try an address with an unknown id, one for a prompt the user cannot see, and one for a prompt in Trash.

**Acceptance Scenarios**:

1. **Given** a prompt's address, **When** a signed-in user with access opens it directly, **Then** the library loads with that prompt shown in the pane, and its row is highlighted if it is in the loaded part of the list.
2. **Given** the user selected A, then B, then C by clicking rows, **When** they press Back, **Then** B is selected and the address is B's; **When** they press Back again, **Then** A is selected; **When** they press Forward, **Then** B is selected again.
3. **Given** a selected prompt, **When** the user reloads the page, **Then** the same prompt is selected and shown.
4. **Given** an address whose id does not exist, belongs to a prompt the user may not see, or belongs to a prompt in Trash, **When** the user opens it, **Then** the pane shows the same not-found state in all three cases, and nothing on the page or in its response tells the cases apart.
5. **Given** a prompt opened from a view such as Favourites or Shared with me, **When** the user copies the address and opens it in a new tab, **Then** the same view is shown with the same prompt selected.
6. **Given** a prompt address, **When** a signed-out user opens it on an instance with sign-in required, **Then** they are sent to sign in, and after signing in (including a two-factor step) they land on the requested prompt address.
7. **Given** a sign-in link whose return address points to another site, a protocol-relative path or a non-library path, **When** the user signs in, **Then** they land on the library as today.

---

### User Story 3 - Browse and copy with the keyboard only (Priority: P2)

A keyboard-only user moves through the list with the arrow keys, sees the pane follow, moves into the pane with Enter, fills placeholders and copies, then returns to the list where they left off.

**Why this priority**: The list is now the main way into every prompt, so it must work without a mouse. It is P2 because P1 already gives mouse and touch users the full flow.

**Independent Test**: Using only the keyboard, reach the list, move down three rows, enter the pane, fill one placeholder, copy, and return to the list. Check that focus is visible at every step and that the clipboard holds the filled text.

**Acceptance Scenarios**:

1. **Given** focus on a list row, **When** the user presses Down or Up, **Then** the next or previous row becomes selected and focused, and the pane shows it.
2. **Given** a selected row, **When** the user presses Enter, **Then** focus moves into the pane, to its first interactive element or its heading.
3. **Given** focus inside the pane, **When** the user presses Escape (outside an open menu or dialog), **Then** focus returns to the selected row.
4. **Given** keyboard use anywhere in the list or the pane, **Then** the focused element always has a visible focus indicator.
5. **Given** the user holds Down to move quickly through many rows, **When** they stop, **Then** the pane shows the row they stopped on and never the content of a row they passed.
6. **Given** a screen reader, **When** the selection changes, **Then** the new selection is announced by title.

---

### User Story 4 - Use the library on a phone (Priority: P2)

Below the large breakpoint, the list fills the screen. Selecting a row opens the prompt full screen with a Back control. Back returns to the list where the user left it.

**Why this priority**: The library is used on phones, and a two-pane layout does not fit at 390 px. Without this story, small screens would break.

**Independent Test**: At 390 px width, scroll the list, open a prompt, copy it, go back with the on-screen Back control and with the browser's Back, and check that the list keeps its scroll position and that nothing scrolls sideways.

**Acceptance Scenarios**:

1. **Given** a width below the large breakpoint, **When** the library loads with no prompt in the address, **Then** the list fills the width and no pane is visible.
2. **Given** that layout, **When** the user selects a row, **Then** the prompt opens full screen with a visible Back control, and the address changes to the prompt's.
3. **Given** the full-screen prompt, **When** the user activates the on-screen Back control or the browser's Back, **Then** the list returns with the same scroll position, loaded pages and filters.
4. **Given** a prompt address opened directly at that width, **Then** the prompt opens full screen, and Back leads to the list.
5. **Given** a 390 px width, **Then** neither the list, nor the full-screen prompt, nor any empty or not-found state scrolls horizontally, including with long titles, long tags and long unbroken content.
6. **Given** the user resizes across the breakpoint with a prompt selected, **Then** the layout switches between two panes and full screen without losing the selection.

---

### User Story 5 - Clear empty and not-found states (Priority: P3)

Whatever the state of the library, the list and the pane say what is going on and what the user can do next.

**Why this priority**: These states are rarer, but a blank pane or list reads as broken.

**Independent Test**: Check each state with a fresh account, a search with no matches, a library with prompts and nothing selected, and an unknown prompt address.

**Acceptance Scenarios**:

1. **Given** a library with no items, **Then** the list shows an empty state with a way to create the first prompt, and the pane is not shown or shows nothing selected.
2. **Given** filters or a search with no matches, **Then** the list shows a no-results state naming the cause and offering to clear the filters.
3. **Given** a library with items and no selection at desktop width, **Then** the pane shows a nothing-selected state that tells the user to pick a prompt.
4. **Given** an unknown or forbidden prompt address, **Then** the pane shows a not-found state with a way back to the list, and the list stays usable beside it.

---

### User Story 6 - Skills in the same list (Priority: P3)

> **Superseded by #155 (2026-12-15)**: skills now open in the reading pane, with their own address, exactly like prompts. The skill summary, the separate skill view and the Enter-opens-the-view rule below (FR-024 for skills, FR-037, FR-038) no longer apply.

Skills appear in the list beside prompts, marked as skills. Opening a skill row opens today's skill view until skills move into the pane (#155).

**Why this priority**: The library already mixes prompts and skills. The list must not hide skills, but their pane view belongs to #155.

**Independent Test**: In a library with prompts and skills, check that skill rows carry the skill marker, that the Skills view lists only skills, and that opening a skill row opens today's skill view.

**Acceptance Scenarios**:

1. **Given** a library with prompts and skills, **Then** both appear in the list, and skill rows carry a visible skill marker.
2. **Given** a skill row, **When** the user activates it by click, tap or Enter, **Then** today's skill view opens, and closing it returns to the list with the previous prompt selection unchanged.
3. **Given** keyboard selection landing on a skill row with Up or Down, **Then** the pane shows a short skill summary (name, description, skill marker) with an Open action, and no view opens on its own.

---

### Edge Cases

- **Deep link to an item outside the loaded list**: the pane shows the prompt even if its row is on a page not yet loaded or is excluded by the current filters. No row is highlighted until it is loaded. The list does not page forward on its own.
- **Load More and pagination**: loading more rows keeps the selection and the pane unchanged. If the selected row arrives with the new rows, it is highlighted.
- **Filter or search change with a selection**: the pane keeps the selected prompt. If its row leaves the results, no row is highlighted.
- **Fast selection changes**: a slow response for an earlier selection never replaces the pane content of a later one.
- **Item deleted or unshared elsewhere** while selected: the next action on it, or the next reload, shows the not-found state.
- **Prompt moved to Trash, then Undo**: the row returns to the list. The selection is not restored on its own.
- **Unsaved placeholder values**: they are cleared when the selection changes, as they are transient today.
- **Malformed id in the address** (letters, negative numbers, very long values): treated as not found.
- **Very long content**: the pane scrolls on its own, separately from the list, and Copy stays reachable.
- **Read-only access** (a prompt shared with view rights only): the pane hides the actions the user may not take.
- **Anonymous mode** (sign-in disabled): prompt addresses work the same, and the owner field is left out.
- **Copy failure** (clipboard blocked): the same error feedback as today.
- **Bulk selection**: ticking rows for bulk actions does not change the pane selection, and bulk delete of the selected prompt clears the pane like a single delete.

## Requirements *(mandatory)*

### Functional Requirements

**List**

- **FR-001**: The library MUST show items as a single-column list with one row per item, replacing the card grid in every library view (Library, Favourites, Shared with me, Skills).
- **FR-002**: Each row MUST show the title, the category, up to three tags with a count of the remaining ones, the favourite state, the last updated date and, for skills, a skill marker. Rows MUST NOT show the prompt body. Exception: in search results with a content match, a row MAY show the existing match snippet as a third line, since it is search context rather than the body.
- **FR-003**: Each row MUST keep the per-row selection used by bulk actions. Ticking it MUST NOT change the pane selection.
- **FR-004**: The selected row MUST be visibly marked and exposed as selected to assistive technology.
- **FR-005**: Load More, pagination, filters, search and the view base filters MUST keep working with a selection active, without clearing the selection or the pane.

**Reading pane**

- **FR-006**: Selecting a prompt row MUST show the prompt in a reading pane beside the list, without opening a dialog.
- **FR-007**: The pane MUST show the full title, the full content, the category, the tags, the current version, the last updated date and, when sign-in is enabled, the owner.
- **FR-008**: The pane MUST show one labelled input per distinct placeholder in the content and a Copy action. Copy MUST produce the same text as today's placeholder dialog: filled values substituted, unfilled placeholders left as written, nothing stored.
- **FR-009**: Copy for a prompt without placeholders MUST copy the full content, with today's success and failure feedback.
- **FR-010**: The pane MUST offer a favourite toggle and a "…" menu with Edit, Copy+Version, History, Share and Delete (labelled "Move to Trash", FR-046), showing only the actions the current user is allowed to take.
- **FR-011**: Until #152, #153 and #154 land, Edit, History and Share MUST open today's editor and dialogs. When they close, the pane MUST show the current state of the prompt.
- **FR-012**: Delete MUST follow today's flow: confirmation, move to Trash, Undo notification. After it, the pane MUST show the nothing-selected state and the address MUST return to the view's address.
- **FR-013**: The pane MUST scroll separately from the list, and the Copy action MUST stay reachable while reading long content.
- **FR-014**: The pane MUST always show the most recent selection: a response for an earlier selection MUST NOT replace the content of a later one.

**Addresses and history**

- **FR-015**: Each prompt MUST have its own address that identifies the prompt and the library view it was opened from.
- **FR-016**: Opening a prompt address directly MUST load the library in that view with the prompt selected, whether or not its row is in the first loaded page.
- **FR-017**: Selecting a row by click, tap or Enter MUST create a browser history entry. Back and Forward MUST restore the matching selection, or no selection, and the pane MUST follow.
- **FR-018**: Moving the selection with Up and Down MUST update the address without adding a history entry for each row passed, so that Back leaves the keyboard browse in one step.
- **FR-019**: Reloading a prompt address MUST restore the same selection.
- **FR-020**: An address with an unknown, malformed, forbidden or trashed id MUST show the same not-found state in the pane. The page content and the response status MUST NOT reveal which case applies.
- **FR-021**: Access to a prompt through its address MUST follow the same rules as access through the list today, including shares and Trash.
- **FR-022**: A signed-out user opening a prompt address on an instance with sign-in required MUST be sent to sign in, and after a successful sign-in, including a two-factor step, MUST land on the requested prompt address.
- **FR-022a**: The sign-in return address MUST be accepted only when it is a same-site library path (a library view or a prompt address). Any other value, including absolute URLs, protocol-relative paths and encoded variants of them, MUST be ignored and the user MUST land on the library as today.

**Keyboard and accessibility**

- **FR-023**: Up and Down on a focused row MUST move selection and focus to the previous or next row, and the pane MUST follow.
- **FR-024**: Enter on a selected prompt row MUST move focus into the pane. Enter on a skill row MUST open its skill view.
- **FR-025**: The user MUST be able to return focus from the pane to the selected row with the keyboard.
- **FR-026**: Every interactive element in the list and the pane MUST have a visible focus indicator that meets WCAG 2.2 AA contrast.
- **FR-027**: Selection changes MUST be announced to screen readers by item title.
- **FR-028**: Existing library keyboard shortcuts MUST keep working, or be replaced by documented equivalents.

**Small screens**

- **FR-029**: Below the large breakpoint, the list MUST take the full width and selecting a row MUST open the prompt full screen with a visible Back control.
- **FR-030**: The on-screen Back control and the browser's Back MUST both return to the list with its scroll position, loaded pages, filters and search intact.
- **FR-031**: At 390 px width, no part of the list, the full-screen prompt or any empty or not-found state may scroll horizontally.
- **FR-032**: Touch targets in the rows and the full-screen prompt MUST be at least 44 by 44 px.

**Empty and not-found states**

- **FR-033**: The list MUST show distinct states for an empty library (with a way to create the first prompt) and for no results (naming the filters or search and offering to clear them).
- **FR-034**: At desktop width the pane MUST show a nothing-selected state when no item is selected.
- **FR-035**: The pane MUST show a not-found state with a way back to the list when the addressed prompt cannot be shown.

**Skills**

- **FR-036**: Skills MUST appear in the list with a skill marker, in the Library, Favourites and Skills views as today. Skills cannot be shared, so they never appear in Shared with me.
- **FR-037**: Activating a skill row by click, tap or Enter MUST open today's skill view, and closing it MUST return to the list with the previous prompt selection unchanged. Moving onto a skill row with Up or Down is a selection change: the address becomes the view's address and the pane shows the skill summary (FR-038). Skills do not get their own address in this feature (#155).
- **FR-038**: When keyboard selection lands on a skill row, the pane MUST show a short summary (name, description, skill marker) with an Open action, and MUST NOT open the skill view on its own.

**Retired UI**

- **FR-039**: The card grid, the per-card "Read more" control and the placeholder fill-in dialog for library copies MUST be removed, so that the pane is the only place that shows a prompt's full content in the library.
- **FR-040**: All new user-facing text MUST be translated in every language the app ships.

**Design gate**

- **FR-041**: Before implementation starts, a mockup of the list and the pane at desktop width and at 390 px MUST be agreed, covering row content, pane layout, the nothing-selected, empty, no-results and not-found states, and the skill summary. *Met 2026-12-08: `mockup/library-reading-pane.html` is the reference for implementation and review.*

**Agreed layout details (from the mockup)**

- **FR-042**: Rows MUST show the favourite star only when the item is a favourite. The favourite toggle MUST live in the pane only.
- **FR-043**: From 1280 px the filters MUST stay in today's sidebar. From 1024 to 1279 px they MUST move to a toolbar above the list (search field, Category, Tags and Type controls, opening the same filter lists). Below 1024 px today's Filters sheet MUST be used.
- **FR-044**: The open row MUST look different from rows ticked for bulk actions: the open row gets a tinted fill and outline, while ticked rows show only a filled checkbox. Neither may rely on colour alone.
- **FR-045**: In the pane, placeholders still to fill MUST be highlighted differently from filled values, and the text MUST update as the user types. The highlight MUST NOT be the only cue: the token text itself stays visible when empty.
- **FR-046**: The Delete action in the pane menu MUST be labelled "Move to Trash".
- **FR-047**: The pane's content column MUST be capped at a readable width (about 760 px) and centred in the pane.
- **FR-048**: At widths below 1024 px, Copy MUST stay pinned at the bottom of the full-screen prompt.

### Key Entities

- **Library item**: a prompt or a skill as it appears in a list row. Attributes shown: title, category, tags, favourite state, last updated date, kind (prompt or skill).
- **Selection**: the one item currently shown in the pane, or none. It is defined by the address and survives reloads and history navigation. It is separate from the bulk selection.
- **Prompt address**: a stable, shareable address made of the library view and the prompt id. Opening it shows the prompt if the user may see it, and the not-found state otherwise.
- **Placeholder values**: the transient values typed into the pane's placeholder fields for the current selection. Never stored, cleared when the selection changes.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: From the library, a user can read a prompt in full and copy it with placeholders filled in at most 2 activations plus typing (select the row, activate Copy), down from up to 4 today (card, "Read more" or menu, dialog, copy).
- **SC-002**: 100% of prompt addresses reopened after a reload, from a bookmark, or in a new tab show the same prompt, or the not-found state when access was lost.
- **SC-003**: Responses for an unknown id, a forbidden id and a trashed id are identical in status, and in content apart from the requested reference echoed back, in 100% of checks.
- **SC-004**: At desktop width, at least 50% more items are visible above the fold than with today's card grid at the same window size.
- **SC-005**: At 390 px, the list, the full-screen prompt and every empty and not-found state have zero horizontal scroll in automated checks.
- **SC-006**: A keyboard-only user can browse five rows, fill a placeholder and copy without using a pointer, with visible focus at every step.
- **SC-007**: The library keeps zero serious or critical automated accessibility violations in the list, the pane and every state.
- **SC-008**: A follow-up heuristic review of the library raises the critique's Nielsen score above 22/40, with "a prompt has no home" no longer reported.

## Assumptions

- **Breakpoint**: "large" means the app's existing large breakpoint (1024 px). Between the small and large breakpoints the single-column, full-screen flow applies.
- **Default selection**: at desktop width the library opens with nothing selected unless the address names a prompt. It does not auto-select the first row.
- **Filters and search in the address**: out of scope. Only the view and the selected prompt are in the address. Reloading keeps the selection but not the filters, as today.
- **Arrow keys and history**: clicks, taps and Enter create history entries; Up and Down replace the current one (FR-017, FR-018). This keeps Back usable after a long keyboard browse.
- **Placeholder behaviour**: placeholder detection and substitution stay as they are (`[NAME]` and `{NAME}` tokens); only where the fields appear changes.
- **Editor, history and sharing**: today's editor, version history dialog and share dialog are reused unchanged until #152, #153 and #154.
- **Skill view**: today's skill view is reused unchanged until #155.
- **Query lifecycle**: the list already owns its query and request lifecycle (#137, closed), which the selection and address state rely on.
- **Pagination**: list virtualisation stays out of scope (#54). This feature only requires that today's Load More and pagination keep working with the pane.
- **No data changes**: no new stored data. The feature uses existing item data and access rules.
- **Trash**: delete, Trash and Undo behave as in feature 013.

## Known deviations

Verified against the code on 2026-12-09.

- **Return-path allow-list**: `src/web/return_path.py` and `src/web/static/ts/utils/return-path.ts` hold the same two patterns, `^/(favorites|shared|skills)?$` and `^/((favorites|shared)/)?prompts/[1-9][0-9]{0,17}$`, matched in full against the value as received. Neither side decodes a second time (the query parser has already decoded once), so encoded variants of other sites and non-library paths fall back to `/`. Both are tested against the shared fixture `tests/fixtures/return_paths.json`. The allow-list matches FR-022a.
- **Log out does not carry `next`**: `utils/auth-nav.ts` sends the user to plain `/auth/login` after logout. Only the 401 redirects in `utils/api.ts`, `app/index.ts` and `utils/secondary-nav.ts` pass `next`. An already signed-in visitor who opens `/auth/login?next=<allowed path>` is redirected to that path.
- **Locale key parity**: the two plural keys added here, `library.pane.promptLength` and `library.row.moreTags`, have a `_many` form in `fr.json` and `es.json` only (English and German use `_one` and `_other`). All four locales translate every string (FR-040), but `fr` and `es` hold five more keys than `en` and `de` in total; see 012 Known deviations.
